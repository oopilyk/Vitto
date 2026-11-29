import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@0.126.0';
import { zodOutputFormat } from 'npm:@anthropic-ai/sdk@0.126.0/helpers/zod';
import { z } from 'npm:zod@4.6.5';
import { BUSY_MESSAGE, claimAiCall } from '../_shared/aiBudget.ts';
import { MEAL_FIX_SYSTEM_PROMPT, MEAL_SYSTEM_PROMPT, mealAnalysisSchema, mealFixUserText, mealUserText, readCorrection, readMealLanguage } from './mealPrompt.ts';
import { isDevAccount } from '../_shared/devAccount.ts';

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };

/**
 * Photos a single account may send for analysis in a rolling 24 hours.
 *
 * Every call sends an image to Sonnet at a few cents each, so this is also
 * what keeps a Plus subscription profitable: five covers the day's main meals
 * with one to spare, and search and barcode scanning stay free and unlimited
 * past it. Counted by attempt (see _shared/aiBudget.ts), so a photo
 * with no food in it, or one the model fails on, counts the same as a meal.
 */
const MEALS_PER_DAY = 5;
/**
 * Corrections a day that do not count as a photo. A correction sends no image,
 * only words, to a small model, so it costs a fraction of a photo; one a day
 * covers the AI getting a plate wrong without becoming free photo tracking.
 */
const FREE_FIXES_PER_DAY = 1;
/** The dev account's cap: effectively none, but still recorded. */
const DEV_MEALS_PER_DAY = 100_000;

/**
 * The largest photo accepted. The app sends a compressed one (`quality: 0.6`),
 * well under this; the cap is what keeps a hand-made request from becoming an
 * edge-function OOM.
 */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** The whole request: an 8 MB photo as base64 is about 11 MB, plus a little. */
const MAX_REQUEST_BYTES = 12 * 1024 * 1024;
/** What the model can read (see ClaudeImageType). */
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

/**
 * The model that reads the plate. Estimating portions from a photo is where a
 * stronger model earns its price, and photo tracking is Plus-only and capped,
 * so the bill per subscriber stays small. Override with MEAL_MODEL.
 */
const MEAL_MODEL = Deno.env.get('MEAL_MODEL') ?? 'claude-sonnet-5-5';

/**
 * The model for a correction: text only, with the person's words and the
 * earlier estimate, so a small one is plenty. Override with MEAL_FIX_MODEL.
 */
const FIX_MODEL = Deno.env.get('MEAL_FIX_MODEL') ?? 'claude-haiku-5-5';

/** How hard the photo model thinks before answering: low is several seconds faster. */
const MEAL_EFFORT = (['low', 'medium', 'high'] as const).find((level) => level === Deno.env.get('MEAL_EFFORT')) ?? 'low';

/**
 * Its own client rather than the companion's: a photo takes longer to read than
 * a chat reply, and the companion's 20s timeout is sized for chat.
 */
const anthropic = Deno.env.get('ANTHROPIC_API_KEY') ? new Anthropic({ timeout: 45_000, maxRetries: 1 }) : null;

/**
 * What the bytes actually are, from their first few. Claude checks the bytes
 * against the declared type and refuses a mismatch, and the declared type is
 * not reliable (the web picker labels a JPEG image/png), so the bytes win.
 * Null for anything else, HEIC included.
 */
const sniffImageType = (base64: string): ClaudeImageType | null => {
  let head: string;
  try {
    head = atob(base64.slice(0, 24));
  } catch {
    return null;
  }
  const bytes = Array.from(head, (char) => char.charCodeAt(0));
  const starts = (...sig: number[]) => sig.every((byte, index) => bytes[index] === byte);
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && head.slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
};

/** The image types Claude reads. HEIC is not one; the app's picker sends JPEG. */
type ClaudeImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

const MealAnalysisSchema = mealAnalysisSchema(z);


Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Authentication required.' }, 401);
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return json({ error: 'Authentication required.' }, 401);

    // The photo arrives in the request and goes no further than the model: it
    // is never written to storage, a table or a log. Only the analysis is kept.
    // Refused before it is read into memory: a photo is well under this.
    if (Number(request.headers.get('content-length') ?? 0) > MAX_REQUEST_BYTES) {
      return json({ error: 'That image is too large to analyse.' }, 413);
    }
    const { image, pet, correction: rawCorrection, locale } = (await request.json().catch(() => ({}))) as {
      image?: { base64?: unknown; mimeType?: unknown };
      pet?: Record<string, unknown>;
      correction?: unknown;
      locale?: unknown;
    };
    // The app's language when it is not English: the words the person reads come back in it.
    const language = readMealLanguage(locale);
    // A correction ("it's a strawberry matcha with almond milk") re-reads the
    // earlier estimate from words alone: no photo, so it is cheap.
    const correction = readCorrection(rawCorrection);
    if (rawCorrection !== undefined && !correction) return json({ error: 'Tell us what it actually was.' }, 400);
    let imageBase64 = '';
    let imageType = '';
    if (!correction) {
      imageBase64 = typeof image?.base64 === 'string' ? image.base64 : '';
      if (!imageBase64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) return json({ error: 'That photo could not be read.' }, 400);
      // The bytes say what the image is; the label the app sent is only a fallback.
      const declared = typeof image?.mimeType === 'string' ? image.mimeType.toLowerCase() : 'image/jpeg';
      imageType = sniffImageType(imageBase64) ?? declared;
      if (!IMAGE_TYPES.has(imageType)) return json({ error: 'That kind of image is not supported.' }, 415);
      // Base64 is 4 characters per 3 bytes.
      if (Math.floor((imageBase64.length * 3) / 4) > MAX_IMAGE_BYTES) {
        return json({ error: 'That image is too large to analyse.' }, 413);
      }
    }
    // Optional. With it the model also writes the pet's one-line reaction to the
    // plate, in character; without it (the web app) the analysis is unchanged.
    // Only the pet's name, personality and how it feels are sent — nothing
    // about the person.
    const petContext =
      pet && typeof pet === 'object' && typeof pet.name === 'string'
        ? {
            name: String(pet.name).slice(0, 40),
            personality: typeof pet.personality === 'string' ? pet.personality.slice(0, 20) : 'friendly',
            mood: typeof pet.mood === 'string' ? pet.mood.slice(0, 20) : 'content',
            ailments: Array.isArray(pet.ailments)
              ? pet.ailments.filter((a: unknown): a is string => typeof a === 'string').slice(0, 5).map((a: string) => a.slice(0, 24))
              : [],
          }
        : null;
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Photo macro tracking is a Plus feature. Decided here from the verified
    // session and the server-side entitlement, so no client can claim it; the
    // dev account counts as Plus, as it does in the companion function.
    const isDev = isDevAccount(user);
    if (!isDev) {
      const { data: entitlement } = await admin
        .from('companion_entitlements')
        .select('tier, expires_at')
        .eq('user_id', user.id)
        .maybeSingle();
      const lapsed = entitlement?.expires_at && Date.parse(entitlement.expires_at) < Date.now();
      if (entitlement?.tier !== 'plus' || lapsed) {
        return json({ error: 'PLUS_REQUIRED' }, 402);
      }
    }

    // Claimed before anything goes to the model, atomically, so a burst of
    // simultaneous requests cannot all slip under the cap. Plus-only (checked
    // above), so it draws on the paid budget. One correction a day is free;
    // after that a correction counts as one of the day's photos.
    const photoLimit = isDev ? DEV_MEALS_PER_DAY : MEALS_PER_DAY;
    let claim = correction ? await claimAiCall(admin, user.id, 'meal_fix', isDev ? DEV_MEALS_PER_DAY : FREE_FIXES_PER_DAY, 'plus') : null;
    if (claim !== 'ok') claim = await claimAiCall(admin, user.id, 'meal_photo', photoLimit, 'plus');
    if (claim === 'user_limit') {
      return json({ error: `That's ${MEALS_PER_DAY} photo analyses today. Search or scan your food until tomorrow.` }, 429);
    }
    if (claim === 'global_limit') return json({ error: BUSY_MESSAGE }, 503);

    if (!anthropic) throw new Error('ANTHROPIC_API_KEY is not configured.');
    const modelStarted = Date.now();
    const response = await anthropic.messages.parse(
      correction
        ? {
            model: FIX_MODEL,
            max_tokens: 4096,
            // Haiku 5.5 thinks unless told not to, billed as output and out of max_tokens.
            thinking: { type: 'disabled' },
            system: MEAL_FIX_SYSTEM_PROMPT,
            messages: [{ role: 'user', content: mealFixUserText(correction, petContext, language) }],
            output_config: { format: zodOutputFormat(MealAnalysisSchema) },
          }
        : {
            model: MEAL_MODEL,
            // Room to spare: a reply cut off at the limit is unterminated JSON, which
            // cannot be parsed at all and fails the whole photo (a big spread did).
            max_tokens: 4096,
            system: MEAL_SYSTEM_PROMPT,
            messages: [{
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: imageType as ClaudeImageType, data: imageBase64 } },
                { type: 'text', text: mealUserText(petContext, language) },
              ],
            }],
            // Low effort: the model answers after a short look rather than a long
            // think, which made a photo take several seconds longer. Portion
            // estimates held up in testing; MEAL_EFFORT can raise it.
            output_config: { format: zodOutputFormat(MealAnalysisSchema), effort: MEAL_EFFORT },
          },
    );
    console.log(
      `[analyze-meal] ${correction ? FIX_MODEL : MEAL_MODEL} ${Date.now() - modelStarted}ms in=${response.usage.input_tokens} out=${response.usage.output_tokens}`,
    );
    const analysis = response.parsed_output;
    if (!analysis) throw new Error(`Claude returned no meal analysis (stop_reason: ${response.stop_reason}).`);

    const hasMacroSignal = Object.values(analysis.macros).some((value) => value > 0);
    const foodCount = analysis.detectedFoods.length;
    if (analysis.noFoodDetected || (foodCount === 0 && !hasMacroSignal)) {
      // Nothing edible in frame — don't persist a fabricated graded meal.
      return json({ noFoodDetected: true });
    }

    const { error: insertError } = await admin
      .from('meal_analyses')
      .insert({ user_id: user.id, analysis: correction ? { ...analysis, correctedFrom: correction.text } : analysis });
    if (insertError) throw insertError;
    return json({ analysis });
  } catch (error) {
    // The detail goes to the logs, never to the caller.
    console.error('[analyze-meal] failed', error);
    return json({ error: 'Meal analysis failed. Try again.' }, 500);
  }
});