import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@0.126.0';
import { EXTRACT_MODEL, anthropic, chatModelFor, generate } from '../_shared/model.ts';
import { isExpoPushToken } from '../_shared/push.ts';
import { BUSY_MESSAGE, claimAiCall } from '../_shared/aiBudget.ts';
import { bankFor, storedBankFrom } from '../_shared/pushLineBank.ts';
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk@0.126.0/helpers/zod';
import { z } from 'npm:zod@4.6.5';
import {
  BANKED_CHECK_IN_KINDS,
  pickPushLine,
  MAX_TURNS, MEMORY_CATEGORIES, STABLE_SYSTEM_PROMPT, TONE_SIGNALS, DAY,
  accessFor, applyCompanionEvent, devCheckIn, customVoice, applyDisclosure, applyToneSignals, buildPetContext, clamp01, dueImportantEvents,
  dayKey, fillTraits, humanizeReply, initialTraits, levelIndex, limitsFor, sameBasis, mockExtract, mockProactive, mockReply, newCompanionState, observePatterns, pickProactiveTrigger,
  planMemoryWrites, proposalFallbackLine, proposalFrom, renderDynamicSystemPrompt, renderExtractionPrompt, renderProactiveInstruction, sanitizeEventMetadata,
  lifeForTier, rebaseTraits, sanitizeLifeContext, summarizeRelationship, worthRemembering, tickMood, turnsFromContext, COMPANION_EVENT_TYPES,
  PERSONALITY_VOICE,
  type CompanionEvent, type CompanionEventInput, type CompanionMemory, type CompanionMessage, type CompanionState,
  type CompanionTier, type ExtractionResult, type LifeContext, type PersonalityDials, type PetContext, type TraitBasis,
} from '../_shared/companion/index.ts';
import { isDevAccount } from '../_shared/devAccount.ts';
import { zoneOffsetMinutes } from '../_shared/timeZone.ts';

/**
 * The AI companion's one server endpoint.
 *
 * Everything that costs money or changes the character happens HERE and nowhere
 * else: the Claude calls, the usage caps, the entitlement check, and every write
 * to the companion tables (which have no client write policy at all). The phone
 * sends the person's message and a description of their day; it never sends a
 * prompt, never picks a model, and never sees the API key.
 *
 * Actions (POST JSON, authenticated):
 *   state      -> the character, recent messages, and what the account may do
 *   event      -> something happened in their life; shift the character
 *   chat       -> they said something; reply, then learn from it (and maybe propose a settings change)
 *   proactive  -> the app opened; speak first IF a rule says something is worth saying
 *   memories / forgetMemory / forgetAllMemories -> what the pet remembers, and deleting it
 *
 * Secrets: ANTHROPIC_API_KEY. Without it the function still works, on a keyless
 * templated fallback, so the feature can be wired up and tested before the key
 * is set, and a Claude outage degrades to stock replies instead of an error.
 * Optional: COMPANION_CHAT_MODEL (Plus), COMPANION_CUSTOM_MODEL (Plus, "Your own" characters),
 * COMPANION_FREE_CHAT_MODEL, COMPANION_EXTRACT_MODEL.
 */

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

// The models the prototype was built and tuned on: a capable model for the voice
// people actually read, a cheap one for the background classification pass.
const HISTORY_EVENTS = 500;
const HISTORY_WINDOW_MS = 35 * DAY;

const ExtractionSchema = z.object({
  memories: z.array(z.object({
    category: z.enum(MEMORY_CATEGORIES),
    content: z.string(),
    importance: z.number(),
    confidence: z.number(),
    eventDate: z.string().nullable(),
  })),
  toneSignals: z.array(z.enum(TONE_SIGNALS)),
  suggestedNickname: z.string().nullable(),
});

/** Stands in for "no cap" while staying a number every caller already handles. */
const DEV_UNCAPPED = 100_000;
/** Devices kept per person; the oldest beyond this are dropped. */
const MAX_DEVICES_PER_USER = 5;
/** How long a token must sit unused before another account may claim it. */
const DEVICE_HANDOVER_MS = 30 * 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Rows <-> domain. The pure logic works in epoch ms; Postgres in timestamptz.
// ---------------------------------------------------------------------------
const ms = (value: string | null): number | null => (value ? Date.parse(value) : null);
const iso = (value: number | null): string | null => (value === null ? null : new Date(value).toISOString());

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

/**
 * What the traits grew from — the temperament and the dials — rides inside the
 * same jsonb, under keys no trait can have. It has to be recorded: drift
 * accumulates, and after enough of it the traits alone no longer say where
 * they started.
 */
const BASIS_KEY = '_temperament';
const DIALS_KEY = '_dials';
const traitsOf = (stored: Row): Partial<CompanionState['personalityTraits']> => {
  const { [BASIS_KEY]: _basis, [DIALS_KEY]: _dials, ...traits } = stored ?? {};
  return traits as Partial<CompanionState['personalityTraits']>;
};
const basisOf = (stored: Row): TraitBasis | null =>
  stored?.[BASIS_KEY] || stored?.[DIALS_KEY] ? { temperament: stored[BASIS_KEY] ?? null, dials: stored[DIALS_KEY] ?? null } : null;

const toState = (row: Row): CompanionState => ({
  // A row from before a trait existed lacks it; the caller fills it from the seed.
  personalityTraits: traitsOf(row.personality_traits) as CompanionState['personalityTraits'],
  mood: row.mood,
  moodIntensity: row.mood_intensity,
  moodReason: row.mood_reason,
  affection: row.affection,
  trust: row.trust,
  relationshipScore: row.relationship_score,
  relationshipLevel: row.relationship_level,
  relationshipSummary: row.relationship_summary,
  userNickname: row.user_nickname,
  createdAt: Date.parse(row.created_at),
  lastInteractionAt: Date.parse(row.last_interaction_at),
  lastProactiveAt: ms(row.last_proactive_at),
});
const fromState = (state: CompanionState): Row => ({
  personality_traits: state.personalityTraits,
  mood: state.mood,
  mood_intensity: state.moodIntensity,
  mood_reason: state.moodReason,
  affection: state.affection,
  trust: state.trust,
  relationship_score: state.relationshipScore,
  relationship_level: state.relationshipLevel,
  relationship_summary: state.relationshipSummary,
  user_nickname: state.userNickname,
  last_interaction_at: iso(state.lastInteractionAt),
  last_proactive_at: iso(state.lastProactiveAt),
  updated_at: new Date().toISOString(),
});
const toEvent = (row: Row): CompanionEvent => ({
  id: row.id, type: row.type, timestamp: Date.parse(row.occurred_at), metadata: row.metadata ?? {}, reactedAt: ms(row.reacted_at),
});
const toMemory = (row: Row): CompanionMemory => ({
  id: row.id, category: row.category, content: row.content, importance: row.importance, confidence: row.confidence,
  createdAt: Date.parse(row.created_at), lastReferencedAt: Date.parse(row.last_referenced_at), referenceCount: row.reference_count,
  expiresAt: ms(row.expires_at), eventDate: row.event_date, followedUpAt: ms(row.followed_up_at), source: row.source, active: row.active,
});
const toMessage = (row: Row): CompanionMessage => ({
  id: row.id, role: row.role, content: row.content, createdAt: Date.parse(row.created_at), source: row.source, triggerKey: row.trigger_key,
});

// ---------------------------------------------------------------------------
// One request's worth of access to one person's relationship with one pet.
// ---------------------------------------------------------------------------
class Companion {
  constructor(private db: SupabaseClient, private userId: string, private petId: string) {}
  private get owner() { return { user_id: this.userId, pet_id: this.petId }; }

  /**
   * `temperament` is the one the pet wears now. When it is not the one the
   * stored traits grew from (it was changed after adoption), the traits are
   * moved onto it, so the trait description and the voice never disagree.
   */
  async loadState(now: number, temperament?: string, dials?: PersonalityDials | null): Promise<CompanionState> {
    const seedKey = `${this.userId}:${this.petId}`;
    const { data } = await this.db.from('companion_state').select('*').match(this.owner).maybeSingle();
    if (data) {
      const recorded = basisOf(data.personality_traits);
      this.basis = recorded;
      const loaded = toState(data);
      // A trait added since this row was written takes its seed value, so it
      // reads as no drift rather than as a jump.
      const seed = initialTraits(seedKey, recorded?.temperament ?? temperament, recorded?.dials ?? dials);
      const filled = fillTraits(loaded.personalityTraits, seed);
      const state = { ...loaded, personalityTraits: filled };
      if (!temperament) return state;
      const to: TraitBasis = { temperament, dials: dials ?? null };
      const traits = rebaseTraits(filled, seedKey, to, recorded);
      this.basis = to;
      if (traits === filled && recorded && sameBasis(recorded, to) && Object.keys(loaded.personalityTraits).length === Object.keys(filled).length) return state;
      // Moved onto a new basis, a new trait filled in, or an older row getting its origin stamped.
      const rebased = { ...state, personalityTraits: traits };
      await this.saveState(rebased);
      return rebased;
    }
    // First contact. Seeded from the ids and the character picked at onboarding,
    // so a second device racing this insert arrives at the same individual.
    const { data: pet } = await this.db.from('pets').select('personality, personality_dials').eq('id', this.petId).maybeSingle();
    const basis: TraitBasis = { temperament: temperament ?? pet?.personality ?? null, dials: dials ?? pet?.personality_dials ?? null };
    const fresh = newCompanionState(seedKey, now, basis.temperament ?? undefined, basis.dials);
    this.basis = basis;
    const { error } = await this.db.from('companion_state')
      .upsert({ ...this.owner, ...this.row(fresh), created_at: iso(now) }, { onConflict: 'user_id,pet_id', ignoreDuplicates: true });
    if (error) throw error;
    return fresh;
  }

  /**
   * Keeps the freshest description of their day where a scheduled job can read
   * it. The notification job has no phone to ask and cannot build this itself;
   * see the `notify` function for how it accounts for the staleness.
   */
  async rememberLife(life: LifeContext, now: number) {
    await this.db.from('companion_state').update({ last_life: life, last_life_at: iso(now) }).match(this.owner);
  }

  /**
   * Where the user was, from the last description of their day, for the
   * requests that carry no life context of their own (forgetting a memory).
   * Without it their days and hours are read on this machine's UTC.
   */
  async lastUtcOffset(): Promise<number | undefined> {
    const { data } = await this.db.from('companion_state').select('last_life').match(this.owner).maybeSingle();
    const offset = (data?.last_life as LifeContext | null)?.now?.utcOffsetMinutes;
    return typeof offset === 'number' && Number.isFinite(offset) ? offset : undefined;
  }

  /** What the stored traits grew from; known once the state has been loaded. */
  private basis: TraitBasis | null = null;
  private row(state: CompanionState): Row {
    const row = fromState(state);
    if (!this.basis) return row;
    return { ...row, personality_traits: { ...state.personalityTraits, [BASIS_KEY]: this.basis.temperament ?? null, [DIALS_KEY]: this.basis.dials ?? null } };
  }

  async saveState(state: CompanionState) {
    const { error } = await this.db.from('companion_state').update(this.row(state)).match(this.owner);
    if (error) throw error;
  }

  async events(now: number, windowMs = HISTORY_WINDOW_MS): Promise<CompanionEvent[]> {
    const { data, error } = await this.db.from('companion_events').select('*').match(this.owner)
      .gte('occurred_at', iso(now - windowMs)).order('occurred_at', { ascending: false }).limit(HISTORY_EVENTS);
    if (error) throw error;
    // Rows of a type since retired (the mind games' BRAIN_GAME_PLAYED) are left
    // in the table and never read.
    return (data ?? []).filter((row) => (COMPANION_EVENT_TYPES as readonly string[]).includes(row.type)).map(toEvent);
  }

  async memories(): Promise<CompanionMemory[]> {
    const { data, error } = await this.db.from('companion_memories').select('*').match(this.owner).eq('active', true).limit(400);
    if (error) throw error;
    return (data ?? []).map(toMemory);
  }

  /** Oldest first. */
  async messages(limit: number): Promise<CompanionMessage[]> {
    const { data, error } = await this.db.from('companion_messages').select('*').match(this.owner)
      .order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return (data ?? []).map(toMessage).reverse();
  }

  async appendMessage(message: { role: 'user' | 'pet'; content: string; source?: 'reply' | 'proactive'; triggerKey?: string | null; usage?: unknown }) {
    const { data, error } = await this.db.from('companion_messages').insert({
      ...this.owner, role: message.role, content: message.content.slice(0, 4000), source: message.source ?? 'reply',
      trigger_key: message.triggerKey ?? null, usage: message.usage ?? null,
    }).select('*').single();
    if (error) throw error;
    return toMessage(data);
  }

  /** Applies something that happened, and stores everything the reducer decided. */
  async record(state: CompanionState, input: CompanionEventInput, life: LifeContext | undefined, now: number, options: { silent?: boolean } = {}) {
    const history = await this.events(now);
    const outcome = applyCompanionEvent(state, input, history, life, now, options);
    const { error } = await this.db.from('companion_events').insert(outcome.events.map((event) => ({
      ...this.owner, type: event.type, metadata: event.metadata ?? {}, occurred_at: iso(event.timestamp), reacted_at: iso(event.reactedAt),
    })));
    if (error) throw error;
    if (outcome.memories.length) await this.writeMemories(outcome.memories, now, 'event');
    await this.saveState(outcome.state);
    return outcome.state;
  }

  async writeMemories(extracted: ExtractionResult['memories'], now: number, source: 'extraction' | 'event'): Promise<number[]> {
    const { writes, createdImportance } = planMemoryWrites(await this.memories(), extracted, now, source);
    for (const write of writes) {
      if (write.kind === 'insert') {
        const m = write.memory;
        await this.db.from('companion_memories').insert({
          ...this.owner, category: m.category, content: m.content, importance: m.importance, confidence: m.confidence,
          reference_count: 0, expires_at: iso(m.expiresAt), event_date: m.eventDate, source: m.source, active: true,
        });
      } else {
        const p = write.patch;
        await this.db.from('companion_memories').update({
          content: p.content, importance: p.importance, confidence: p.confidence, reference_count: p.referenceCount,
          last_referenced_at: iso(p.lastReferencedAt ?? now), expires_at: iso(p.expiresAt ?? null),
          event_date: p.eventDate ?? null, followed_up_at: iso(p.followedUpAt ?? null),
        }).eq('id', write.id).match(this.owner);
      }
    }
    return createdImportance;
  }

  async touchMemories(ids: string[], now: number) {
    if (!ids.length) return;
    // Referenced memories rank higher next time; a plain bump is enough.
    const { data } = await this.db.from('companion_memories').select('id, reference_count').in('id', ids).match(this.owner);
    for (const row of data ?? []) {
      await this.db.from('companion_memories').update({ reference_count: row.reference_count + 1, last_referenced_at: iso(now) }).eq('id', row.id);
    }
  }

  async markReacted(ids: string[], now: number) {
    if (ids.length) await this.db.from('companion_events').update({ reacted_at: iso(now) }).in('id', ids).match(this.owner);
  }
  async markFollowedUp(id: string, now: number) {
    await this.db.from('companion_memories').update({ followed_up_at: iso(now) }).eq('id', id).match(this.owner);
  }

  /** Usage over a ROLLING 24 hours: no time zone to get wrong, and nothing to game at midnight. */
  async usage(now: number) {
    const since = iso(now - DAY);
    const count = async (role: 'user' | 'pet', source?: 'proactive') => {
      let query = this.db.from('companion_messages').select('id', { count: 'exact', head: true })
        .eq('user_id', this.userId).eq('role', role).gte('created_at', since);
      if (source) query = query.eq('source', source);
      const { count: total } = await query;
      return total ?? 0;
    };
    // Side by side: two independent counts, not one after the other.
    const [sent, proactive] = await Promise.all([count('user'), count('pet', 'proactive')]);
    return { sent, proactive };
  }

  async tier(now: number): Promise<CompanionTier> {
    const { data } = await this.db.from('companion_entitlements').select('tier, expires_at').eq('user_id', this.userId).maybeSingle();
    if (!data || (data.expires_at && Date.parse(data.expires_at) < now)) return 'free';
    return data.tier === 'plus' ? 'plus' : 'free';
  }

  /**
   * Counted from the event log, not the transcript: messages are deleted after
   * 90 days (20261023120000_companion_messages_retention.sql), and "talked 40
   * times" from a pet known for a year would be wrong. Every chat message
   * records a USER_SENT_MESSAGE event, and events are kept.
   */
  async stats() {
    const { count } = await this.db.from('companion_events').select('id', { count: 'exact', head: true })
      .match(this.owner).eq('type', 'USER_SENT_MESSAGE');
    const { data } = await this.db.from('companion_events').select('occurred_at').match(this.owner).eq('type', 'USER_SENT_MESSAGE')
      .order('occurred_at', { ascending: false }).limit(400);
    const daysActive = new Set((data ?? []).map((row) => String(row.occurred_at).slice(0, 10))).size;
    return { messageCount: count ?? 0, daysActive };
  }

  /** What the pet remembers now, for the person to look over: most important first, then newest. */
  async rememberedNow(now: number): Promise<CompanionMemory[]> {
    const { data, error } = await this.db.from('companion_memories').select('*').match(this.owner).eq('active', true)
      // Expired ones are out of the prompt already (see rankMemories); listing them would be misleading.
      .or(`expires_at.is.null,expires_at.gt.${iso(now)}`)
      .order('importance', { ascending: false }).order('created_at', { ascending: false }).limit(400);
    if (error) throw error;
    return (data ?? []).map(toMemory);
  }

  /**
   * Deleted, not deactivated: this is the person asking for it to be gone.
   * Returns how many rows went. Every row of theirs for this pet when `id` is
   * absent, expired and inactive ones included.
   */
  async forget(id?: string): Promise<number> {
    let query = this.db.from('companion_memories').delete({ count: 'exact' }).match(this.owner);
    if (id) query = query.eq('id', id);
    const { count, error } = await query;
    if (error) throw error;
    return count ?? 0;
  }
}

// ---------------------------------------------------------------------------
// The model calls.
// ---------------------------------------------------------------------------
const extract = async (ctx: PetContext, userText: string, replyText: string, existing: string[], askForNickname: boolean): Promise<ExtractionResult> => {
  if (!anthropic) return mockExtract(userText);
  try {
    const response = await anthropic.messages.parse({
      model: EXTRACT_MODEL,
      max_tokens: 1024,
      // Haiku 5.5 thinks unless told not to, billed as output and out of max_tokens.
      thinking: { type: 'disabled' },
      system: renderExtractionPrompt({ petName: ctx.life.pet.name, existingMemories: existing, askForNickname, language: ctx.life.language }),
      messages: [{
        role: 'user',
        // Their date, not this machine's UTC one: in the evening that is already tomorrow.
        content: `Today is ${ctx.life.now.weekday}, ${dayKey(Date.now(), ctx.life.now.utcOffsetMinutes)}.\n\nConversation:\nUser: ${userText}\n${ctx.life.pet.name}: ${replyText}`,
      }],
      output_config: { format: zodOutputFormat(ExtractionSchema) },
    });
    const parsed = response.parsed_output;
    if (!parsed) return { memories: [], toneSignals: [] };
    return {
      memories: parsed.memories.map((m) => ({ ...m, importance: clamp01(m.importance), confidence: clamp01(m.confidence) })),
      toneSignals: parsed.toneSignals,
      suggestedNickname: parsed.suggestedNickname,
    };
  } catch (error) {
    // Best-effort background work; it must never break the chat.
    console.error('[companion] extraction failed', error instanceof Anthropic.APIError ? error.message : error);
    return { memories: [], toneSignals: [] };
  }
};

/** Memory extraction, personality drift and trust. Runs after the reply is sent. */
const learnFrom = async (companion: Companion, ctx: PetContext, userText: string, replyText: string, now: number) => {
  try {
    const state = await companion.loadState(now);
    const close = levelIndex(state.relationshipLevel) >= levelIndex('CLOSE_FRIEND');
    const known = (await companion.memories()).map((m) => m.content).slice(0, 60);
    // Extraction is a second model call per message, and most messages carry
    // nothing to remember. The rest still teach tone (the regex read is free),
    // so the personality keeps drifting either way.
    const found = worthRemembering(userText, ctx.life.language)
      ? await extract(ctx, userText, replyText, known, close && !state.userNickname)
      : { memories: [], toneSignals: mockExtract(userText).toneSignals };

    const created = await companion.writeMemories(found.memories.slice(0, 6), now, 'extraction');
    let next = state;
    if (found.toneSignals.length) next = { ...next, personalityTraits: applyToneSignals(next.personalityTraits, found.toneSignals) };
    const disclosed = Math.max(0, ...created);
    if (disclosed >= 0.5) next = { ...next, ...applyDisclosure(next, disclosed) };
    if (close && !state.userNickname && found.suggestedNickname) next = { ...next, userNickname: found.suggestedNickname.slice(0, 24) };

    const stats = await companion.stats();
    const memoryCount = (await companion.memories()).length;
    next = { ...next, relationshipSummary: summarizeRelationship(next, { ...stats, memoryCount }, observePatterns(await companion.events(now), now, ctx.life.now.utcOffsetMinutes), now) };
    await companion.saveState(next);
  } catch (error) {
    console.error('[companion] learning failed', error);
  }
};

/**
 * After memories are forgotten. The relationship summary in the prompt says how
 * much the pet knows about them ("you know a fair amount about their life"),
 * and would go on saying it until the next memory pass; it is redone now.
 */
const resummarize = async (companion: Companion, now: number) => {
  try {
    const state = await companion.loadState(now);
    const memoryCount = (await companion.memories()).length;
    const relationshipSummary = summarizeRelationship(
      state,
      { ...(await companion.stats()), memoryCount },
      observePatterns(await companion.events(now), now, await companion.lastUtcOffset()),
      now,
    );
    await companion.saveState({ ...state, relationshipSummary });
  } catch (error) {
    // The forgetting already happened; a stale summary must not report it as failed.
    console.error('[companion] resummarize failed', error);
  }
};

/** Finish work after responding, where the runtime allows it; otherwise wait for it. */
const inBackground = async (work: Promise<unknown>) => {
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(work);
  else await work;
};

// ---------------------------------------------------------------------------
Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Authentication required.' }, 401);
    const asUser = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: 'Authentication required.' }, 401);

    const body = await request.json().catch(() => null);
    const action = body?.action;
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Where to send a notification, and when not to. Handled before the pet
    // check because a device belongs to a person, not to one of their pets.
    // Written here with the service role rather than by the client: the table
    // has no write policy, so nobody can point somebody else's push token at
    // their own pet and have that phone light up with a stranger's messages.
    if (action === 'registerDevice' || action === 'forgetDevice') {
      const token = body?.token;
      if (!isExpoPushToken(token)) return json({ error: 'Invalid device token.' }, 400);
      if (action === 'forgetDevice') {
        await admin.from('push_devices').delete().eq('token', token).eq('user_id', user.id);
        return json({ ok: true });
      }
      const hour = (value: unknown, fallback: number) =>
        typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 23 ? value : fallback;
      const offset = typeof body?.utcOffsetMinutes === 'number' && Number.isFinite(body.utcOffsetMinutes)
        ? Math.round(Math.max(-840, Math.min(840, body.utcOffsetMinutes)))
        : 0;
      // Kept only when this runtime knows it, so the notify job can trust it.
      const timeZone = zoneOffsetMinutes(body?.timeZone, Date.now()) === null ? null : body.timeZone as string;
      // A token another account is still actively using is not ours to take:
      // registering it would point their phone at this account's pet. It moves
      // only once that account has gone quiet on it (or signed out, which
      // deletes the row), as happens when a phone changes hands.
      const { data: holder } = await admin.from('push_devices').select('user_id, last_seen_at').eq('token', token).maybeSingle();
      if (holder && holder.user_id !== user.id && Date.now() - Date.parse(holder.last_seen_at) < DEVICE_HANDOVER_MS) {
        return json({ error: 'That device is registered to another account.' }, 409);
      }
      const { data: saved, error } = await admin.from('push_devices').upsert({
        token,
        user_id: user.id,
        platform: ['ios', 'android'].includes(body?.platform) ? body.platform : 'unknown',
        utc_offset_minutes: offset,
        // Only from builds that send it: an older one must not wipe it.
        ...(timeZone ? { time_zone: timeZone } : {}),
        // Only when the caller actually said so. Every launch re-registers to
        // refresh the timezone, and defaulting this to true there would
        // silently switch notifications back on for somebody who turned them
        // off — the one bug that gets an app reported rather than uninstalled.
        ...(typeof body?.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        quiet_start: hour(body?.quietStart, 22),
        quiet_end: hour(body?.quietEnd, 8),
        last_seen_at: iso(Date.now()),
      }, { onConflict: 'token' }).select('enabled').single();
      if (error) throw error;
      // A person has a phone or two, not hundreds: keep their most recent few.
      const { data: mine } = await admin.from('push_devices').select('token')
        .eq('user_id', user.id).order('last_seen_at', { ascending: false });
      const extra = (mine ?? []).slice(MAX_DEVICES_PER_USER).map((row) => row.token);
      if (extra.length) await admin.from('push_devices').delete().eq('user_id', user.id).in('token', extra);
      return json({ ok: true, enabled: saved.enabled as boolean });
    }

    const petId = body?.petId;
    if (typeof petId !== 'string' || !/^[0-9a-f-]{36}$/i.test(petId)) return json({ error: 'Invalid pet.' }, 400);

    // Being able to READ a pet is not enough: accepted friends can read each
    // other's pets. Only someone who actually cares for this pet may talk to it.
    // The plan is looked up alongside the membership check rather than after
    // it: it reads only this person's own entitlement, so starting early
    // reveals nothing, and opening the chat waits on one round trip, not two.
    const now = Date.now();
    const companion = new Companion(admin, user.id, petId);
    const isDev = isDevAccount(user);
    const tierLookup = isDev ? Promise.resolve<CompanionTier>('plus') : companion.tier(now);
    tierLookup.catch(() => undefined); // awaited below; never an unhandled rejection meanwhile
    const { data: isMember } = await asUser.rpc('is_active_pet_member', { p_pet_id: petId });
    if (isMember !== true) {
      // The creator of a pet with no membership rows yet. Not one who has left
      // a shared pet: `pets.user_id` stays on them, but the pet is not theirs.
      const [{ data: owned }, { data: left }] = await Promise.all([
        admin.from('pets').select('id').eq('id', petId).eq('user_id', user.id).maybeSingle(),
        admin.from('pet_members').select('pet_id')
          .eq('pet_id', petId).eq('user_id', user.id).not('left_at', 'is', null).maybeSingle(),
      ]);
      if (!owned || left) return json({ error: 'That pet is not yours to talk to.' }, 403);
    }

    const sentLife = body?.life ? sanitizeLifeContext(body.life) : undefined;
    // A dev account is treated as paid, and then some: it gets the `plus` tier
    // so everything a subscriber would see can be tested, and no daily ceiling,
    // because testing is exactly the use that burns through one. Decided here,
    // from the verified session's email — nothing the client sends can claim it.
    const tier: CompanionTier = await tierLookup;
    const limits = isDev ? { ...limitsFor('plus'), messagesPerDay: DEV_UNCAPPED, proactivePerDay: DEV_UNCAPPED } : limitsFor(tier);
    // Personalities are Plus: a free pet speaks in the default voice whatever
    // temperament, dials or persona the phone sent.
    const life = sentLife ? lifeForTier(sentLife, tier) : undefined;
    const model = chatModelFor(tier, life?.pet.temperament);
    // Kept for the notification job, which has no phone to ask. Deliberately
    // not awaited and never fatal: a failed cache write must not cost somebody
    // their reply, and the next request writes it again. Cached with the tier
    // already applied, so the job speaks exactly as this does (the dev account
    // included, which only this function can recognise).
    if (life) companion.rememberLife(life, now).catch((error) => console.error('[companion] life cache failed', error));
    const access = async () => {
      const resolved = accessFor(tier, (await companion.usage(now)).sent);
      return isDev ? { ...resolved, messagesLeftToday: DEV_UNCAPPED, canChat: true } : resolved;
    };

    // Opening the chat. Everything it needs is fetched at once rather than in
    // turn, only the two days of events the mood tick reads (not the whole
    // history window), and the ticked state is saved after replying: the
    // screen shows the state it is sent, so nothing waits on that write.
    if (action === 'state') {
      const [loaded, recent, messages, usageNow] = await Promise.all([
        companion.loadState(now, life?.pet.temperament, life?.pet.dials),
        companion.events(now, 2 * DAY),
        companion.messages(50),
        access(),
      ]);
      const state = tickMood(loaded, recent, life, now);
      await inBackground(companion.saveState(state).catch((error) => console.error('[companion] state save failed', error)));
      return json({ state, messages, access: usageNow });
    }

    if (action === 'event') {
      const type = body?.event?.type;
      // App builds from before the mind games were retired still send their
      // sessions. Taken and dropped, so those builds see no error.
      if (type === 'BRAIN_GAME_PLAYED') return json({ state: await companion.loadState(now, life?.pet.temperament, life?.pet.dials) });
      if (!(COMPANION_EVENT_TYPES as readonly string[]).includes(type)) return json({ error: 'Unknown event.' }, 400);
      // Clamped into the recent past, never restamped as "now": an old event from
      // a health backfill must not look fresh, or the pet would react to a workout
      // from Tuesday as though it had just happened.
      const claimed = typeof body.event.timestamp === 'number' && Number.isFinite(body.event.timestamp) ? body.event.timestamp : now;
      const timestamp = Math.min(now, Math.max(now - 2 * DAY, claimed));
      const state = await companion.record(await companion.loadState(now, life?.pet.temperament, life?.pet.dials), { type, timestamp, metadata: sanitizeEventMetadata(body.event.metadata) }, life, now);
      return json({ state });
    }

    if (action === 'chat') {
      if (!life) return json({ error: 'Missing context.' }, 400);
      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      if (!message) return json({ error: 'Say something first.' }, 400);
      if (message.length > limits.maxMessageLength) return json({ error: `Keep it under ${limits.maxMessageLength} characters.` }, 400);
      const before = await access();
      if (!before.canChat) return json({ error: 'DAILY_LIMIT', access: before }, 429);
      // The count above is for the screen; this is the cap. It is claimed
      // atomically before anything is spent, so a burst of simultaneous
      // messages cannot all slip under it.
      const claim = await claimAiCall(admin, user.id, 'chat', limits.messagesPerDay, tier);
      if (claim === 'user_limit') return json({ error: 'DAILY_LIMIT', access: before }, 429);
      if (claim === 'global_limit') return json({ error: BUSY_MESSAGE }, 503);

      // The event first, so the reply already reflects it (and any derived
      // "returned after absence"). Silent, because the reply IS the reaction.
      const state = await companion.record(await companion.loadState(now, life?.pet.temperament, life?.pet.dials), { type: 'USER_SENT_MESSAGE', metadata: { length: message.length } }, life, now, { silent: true });
      const userMessage = await companion.appendMessage({ role: 'user', content: message });

      const loadedAt = Date.now();
      const [events, memories, history] = await Promise.all([companion.events(now), companion.memories(), companion.messages(MAX_TURNS)]);
      const ctx = buildPetContext({ state, life, events, memories, messages: history, currentMessage: message, now });
      const turns = turnsFromContext(ctx);
      const askedAt = Date.now();
      const generated = await generate(ctx, turns, () => mockReply(ctx, message), 'companion', model, { proposals: true });
      // What the model asked to change, checked here and never taken on its
      // word: it may only be something this message asked for, inside the
      // app's limits. Nothing is written; the phone shows it as a card and the
      // person's own tap saves it, through their own session (see proposals.ts).
      // Not stored either: it rides on this response only, so a reloaded chat
      // never shows a card that could be tapped twice.
      const proposal = proposalFrom(generated.toolCalls, life, message);
      if (generated.toolCalls.length && !proposal) console.log('[companion] chat: proposal dropped');
      const text = generated.text || proposalFallbackLine(proposal, life?.language);
      console.log(`[companion] chat: reads ${askedAt - loadedAt}ms, model ${Date.now() - askedAt}ms, degraded=${generated.degraded}`);
      const reply = await companion.appendMessage({ role: 'pet', content: text, usage: generated.usage });

      // Whatever the reply may have spoken about is now handled, including a due
      // event it had in mind, so the pet does not raise the same thing twice.
      await companion.markReacted(events.filter((e) => e.reactedAt === null).map((e) => e.id), now);
      const inMind = new Set(ctx.relevantMemories.map((m) => m.id));
      for (const due of dueImportantEvents(memories, now, ctx.life.now.utcOffsetMinutes)) if (inMind.has(due.id)) await companion.markFollowedUp(due.id, now);
      await companion.touchMemories([...inMind], now);

      // A templated fallback reply teaches nothing worth a second model call.
      // Remembering is Plus: the memory pass is a second model call on every
      // message, so free chat skips it and costs about half as much.
      if (!generated.degraded && tier === 'plus') await inBackground(learnFrom(companion, ctx, message, text, now));

      return json({ userMessage, reply, state, access: await access(), degraded: generated.degraded, proposal });
    }

    if (action === 'proactive') {
      if (!life) return json({ error: 'Missing context.' }, 400);
      const events = await companion.events(now);
      const state = tickMood(await companion.loadState(now, life?.pet.temperament, life?.pet.dials), events.filter((e) => now - e.timestamp < 2 * DAY), life, now);
      const [memories, recentMessages] = await Promise.all([companion.memories(), companion.messages(40)]);
      // The rules decide WHETHER to speak. No rule fires, no model is called.
      // A dev account can name a check-in to hear it now (see `devCheckIn`).
      const forced = isDev ? devCheckIn(body?.force, life) : null;
      const fire = forced ?? pickProactiveTrigger({ state, events, memories, recentMessages, life, now });
      // Banked check-ins (away for a while, streak at risk) are a line the pet
      // already wrote in its own voice, so they cost no model call per send:
      // only the daily count applies, not the AI budget.
      const banked = fire ? BANKED_CHECK_IN_KINDS.has(fire.lineKind) : false;
      if (
        !fire ||
        (await companion.usage(now)).proactive >= limits.proactivePerDay ||
        (!banked && (await claimAiCall(admin, user.id, 'proactive', limits.proactivePerDay, tier)) !== 'ok')
      ) {
        await companion.saveState(state);
        return json({ message: null, trigger: null, state });
      }
      let text: string;
      let usage: unknown;
      if (banked) {
        const { data: stored } = await admin.from('companion_state').select('push_lines, push_lines_key, push_lines_at')
          .match({ user_id: user.id, pet_id: petId }).maybeSingle();
        // The bank is written once and reused for a month; this only calls the
        // model if the pet has no current bank yet (see _shared/pushLineBank.ts).
        const written = await bankFor(
          admin,
          { userId: user.id, petId, tier, life },
          storedBankFrom(stored),
          () => buildPetContext({ state, life, events, memories, messages: recentMessages, currentMessage: '', now }),
          now,
        );
        const alreadySent = recentMessages.filter((message) => message.source === 'proactive').map((message) => message.content);
        text = pickPushLine(written.bank, fire.lineKind, fire.lineVars, alreadySent, now / 60_000) ?? mockProactive(fire.situation);
        usage = written.usage;
      } else {
        const ctx = buildPetContext({ state, life, events, memories, messages: recentMessages, currentMessage: fire.situation, now });
        const turns: Anthropic.MessageParam[] = [...turnsFromContext(ctx), { role: 'user', content: renderProactiveInstruction(fire.situation) }];
        const generated = await generate(ctx, turns, () => mockProactive(fire.situation), 'companion', model);
        text = generated.text;
        usage = generated.usage;
      }
      const message = await companion.appendMessage({ role: 'pet', content: text, source: 'proactive', triggerKey: fire.key, usage });
      await companion.markReacted(fire.markEventsReacted, now);
      if (fire.markMemoryFollowedUp) await companion.markFollowedUp(fire.markMemoryFollowedUp, now);
      const next = { ...state, lastProactiveAt: now };
      await companion.saveState(next);
      return json({ message, trigger: fire.key, state: next });
    }

    /**
     * Everything the pet is about to be told, without telling it.
     *
     * No model call, so inspecting the prompt costs nothing and can be done as
     * often as you like — which is the point: the expensive way to debug a
     * prompt is to keep sending it. Gated to the dev allowlist because it
     * returns the system prompt verbatim.
     */
    if (action === 'debug') {
      if (!isDev) return json({ error: 'Not available.' }, 403);
      if (!life) return json({ error: 'Missing context.' }, 400);
      const events = await companion.events(now);
      const state = tickMood(await companion.loadState(now, life?.pet.temperament, life?.pet.dials), events.filter((e) => now - e.timestamp < 2 * DAY), life, now);
      const [memories, recentMessages] = await Promise.all([companion.memories(), companion.messages(40)]);
      const ctx = buildPetContext({ state, life, events, memories, messages: recentMessages, currentMessage: body?.message, now });
      const dynamic = renderDynamicSystemPrompt(ctx);
      const turns = turnsFromContext(ctx);
      const fire = pickProactiveTrigger({ state, events, memories, recentMessages, life, now });
      // Characters over four, which is close enough to plan a budget on and
      // needs no extra API round trip to work out.
      const estimate = (text: string) => Math.round(text.length / 4);
      const historyTokens = turns.reduce((total, turn) => total + estimate(turn.content) + 4, 0);
      return json({
        provider: anthropic ? model : 'mock (no ANTHROPIC_API_KEY set)',
        state,
        counts: { memories: memories.length, events: events.length, messages: recentMessages.length },
        usage: await companion.usage(now),
        access: await access(),
        trigger: fire ? { key: fire.key, situation: fire.situation, priority: fire.priority } : null,
        voice: life.pet.temperament === 'custom' ? (customVoice(life.pet.persona) ?? null) : life.pet.temperament ? (PERSONALITY_VOICE[life.pet.temperament] ?? null) : null,
        memories: memories.slice(0, 40),
        recentEvents: ctx.recentEvents,
        patterns: ctx.userPatterns,
        selected: ctx.relevantMemories,
        prompt: { stable: STABLE_SYSTEM_PROMPT, dynamic, turns },
        tokens: { stable: estimate(STABLE_SYSTEM_PROMPT), dynamic: estimate(dynamic), history: historyTokens },
      });
    }

    /**
     * What the pet remembers about them, and forgetting it. Everyone's, free or
     * Plus: it is their data. Scoped like everything else here to this user AND
     * this pet, so on a shared pet each carer sees and deletes only their own.
     * Forgetting deletes the rows. Extraction only ever reads the message just
     * sent, never the transcript, so a forgotten fact comes back only if they
     * tell the pet again.
     */
    if (action === 'memories') {
      return json({ memories: await companion.rememberedNow(now) });
    }
    if (action === 'forgetMemory') {
      const memoryId = body?.memoryId;
      if (typeof memoryId !== 'string' || !/^[0-9a-f-]{36}$/i.test(memoryId)) return json({ error: 'Invalid memory.' }, 400);
      if (await companion.forget(memoryId)) await resummarize(companion, now);
      return json({ ok: true });
    }
    if (action === 'forgetAllMemories') {
      const forgotten = await companion.forget();
      if (forgotten) {
        // The notification lines were written with these memories in view; they
        // are told to keep to generalities, but "everything" should mean it.
        await admin.from('companion_state').update({ push_lines: null, push_lines_key: null, push_lines_at: null })
          .match({ user_id: user.id, pet_id: petId });
        await resummarize(companion, now);
      }
      return json({ ok: true, forgotten });
    }

    /** Forgets everything: a fresh stranger with the current temperament. */
    if (action === 'reset') {
      if (!isDev) return json({ error: 'Not available.' }, 403);
      for (const table of ['companion_messages', 'companion_memories', 'companion_events', 'companion_state']) {
        const { error } = await admin.from(table).delete().match({ user_id: user.id, pet_id: petId });
        if (error) throw error;
      }
      return json({ state: await companion.loadState(now, life?.pet.temperament, life?.pet.dials) });
    }

    return json({ error: 'Unknown action.' }, 400);
  } catch (error) {
    // The detail goes to the logs, never to the caller: database and upstream
    // errors name tables, columns and constraints.
    console.error('[companion] request failed', error);
    return json({ error: 'The companion is unavailable.' }, 500);
  }
});
