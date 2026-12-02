import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Modal, Pressable, Text, useWindowDimensions, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { t } from '../i18n';
import { RETRO_BORDER_WIDTH, RETRO_RADIUS, retroPressed, retroShadow } from '../petWorld/retroStyle';
import { fonts, themedStyles, world } from '../theme';

/**
 * A short first-run tour of the main screen: where to log meals, workouts and
 * runs, where today's numbers are, how to talk to the pet, and (on Plus) how to
 * change its personality, on the page where that is done.
 *
 * The things it points at register themselves with `useTourTarget`, so the
 * tour rings whatever is actually on screen wherever it is laid out, rather
 * than guessing coordinates that would drift between phones.
 */

export type TourTargetId =
  | 'kitchen'
  | 'gym'
  | 'today'
  | 'chat'
  | 'level'
  | 'account'
  | 'personality'
  | 'petSwitch'
  | 'foodTabs'
  | 'gymStart'
  | 'workoutTick';

/** A page off the main screen that a step is shown on; the host opens it (see FirstRunTour's onPage). */
export type TourPage = 'personality';

export interface TourStep {
  target: TourTargetId;
  title: string;
  body: string;
  /** Shown on this page rather than the main screen. */
  page?: TourPage;
}

interface TourRegistry {
  register: (id: TourTargetId, ref: RefObject<View | null>) => void;
  unregister: (id: TourTargetId, ref: RefObject<View | null>) => void;
  find: (id: TourTargetId) => RefObject<View | null> | undefined;
}

const TourContext = createContext<TourRegistry | null>(null);

export function TourProvider({ children }: { children: ReactNode }) {
  // Inside another provider (the app's, so pages pushed over the main screen
  // can be pointed at too) this one defers to it rather than hiding it.
  const outer = useContext(TourContext);
  const targets = useRef(new Map<TourTargetId, RefObject<View | null>>());
  const registry = useMemo<TourRegistry>(
    () => ({
      register: (id, ref) => targets.current.set(id, ref),
      unregister: (id, ref) => {
        if (targets.current.get(id) === ref) targets.current.delete(id);
      },
      find: (id) => targets.current.get(id),
    }),
    [],
  );
  if (outer) return <>{children}</>;
  return <TourContext.Provider value={registry}>{children}</TourContext.Provider>;
}

/** A ref for something the tour can point at. Outside a TourProvider it is just a ref. */
export function useTourTarget(id: TourTargetId) {
  const registry = useContext(TourContext);
  const ref = useRef<View>(null);
  useEffect(() => {
    registry?.register(id, ref);
    return () => registry?.unregister(id, ref);
  }, [registry, id]);
  return ref;
}

/**
 * The tour's steps, in order, in the pet's own voice: it is showing you round
 * its world. The personality step only for Plus, which is where choosing one
 * lives: it opens that page and points at the choices. Without Plus the page
 * is only a locked note, so the tour does not go there.
 */
export const tourSteps = (petName: string, plus: boolean): TourStep[] => [
  {
    target: 'kitchen',
    title: t('The kitchen'),
    body: t('Tap here, then Log meal, whenever you eat. Search it, scan the barcode, or snap a photo with Plus. I eat what you eat!'),
  },
  {
    target: 'gym',
    title: t('The gym'),
    body: t('Log your workouts here, runs, walks and rides included. Every session makes me stronger.'),
  },
  {
    target: 'today',
    title: t('Today'),
    body: t('Tap TODAY to see how the day is going: calories, macros, steps and your goals.'),
  },
  {
    target: 'chat',
    title: t('Chat'),
    body: t('Come talk to me here! Ask me anything about health and fitness, or just say what’s up. I remember things about you.'),
  },
  {
    target: 'level',
    title: t('My level'),
    body: t('Every log earns me XP and fills this ring. Tap it to see all my stats and how close I am to evolving!'),
  },
  {
    target: 'account',
    title: t('Your account'),
    body: t('Tap here for your profile, your friends, and all your settings.'),
  },
  ...(plus
    ? [
        {
          target: 'personality' as const,
          page: 'personality' as const,
          title: t('My personality'),
          body: t("This is where you choose who {pet} is. Pick one, fine-tune it with the sliders, or pick Your own and write me a character. Then tap Save character. It's in Settings → Personality any time.", { pet: petName }),
        },
      ]
    : []),
];

/** A room with a tip of its own, shown the first time it is opened (see roomTip). */
export type TipRoom = 'kitchen' | 'gym';

/**
 * One tip inside the Kitchen or the Gym, the first time each is opened, after
 * the tour: what to do in there, not just where it is. One step each, so it
 * reads as a pointer rather than a second tour.
 */
export const roomTip = (room: TipRoom): TourStep[] =>
  room === 'kitchen'
    ? [
        {
          target: 'foodTabs',
          title: t('Logging food'),
          body: t('Everything you eat goes in from here. Fastest: tap Describe and just say what you ate, and I’ll work out the calories. Camera scans barcodes too.'),
        },
      ]
    : [
        {
          target: 'gymStart',
          title: t('Training'),
          body: t('Start today’s routine, pick exercises as you go, or save a routine you’ll do again. Runs, walks and rides go here too.'),
        },
      ];

/** One tip on the first workout: ticking a set is what runs the rest timer. */
export const workoutTip = (): TourStep[] => [
  {
    target: 'workoutTick',
    title: t('Your sets'),
    body: t('Change the weight and reps if they’re different, then tick the set when you finish it. I’ll start your rest timer, and cheer if it’s a record.'),
  },
];

/**
 * The one-step tip shown the first time there are two pets (a joint pet joined
 * or adopted): the name plate at the top is the switch between them.
 */
export const petSwitchTip = (current: string, other: string): TourStep[] => [
  {
    target: 'petSwitch',
    title: t('Two pets now!'),
    body: t("Tap the name up here to switch between {current} and {other}. The little triangle in its corner means there's another pet to see.", { current, other }),
  },
];

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}


export function FirstRunTour({
  steps,
  onDone,
  speaker,
  onPage,
  intro: offerFirst = true,
  inline = false,
}: {
  steps: TourStep[];
  onDone: () => void;
  speaker?: string;
  /** Open on the welcome card first (the full tour); false goes straight to the first step (a one-off tip). */
  intro?: boolean;
  /**
   * Opens the page a step is shown on, or (null) goes back to the main screen
   * for a step after one. Finishing on a page leaves them there, to use it.
   */
  onPage?: (page: TourPage | null) => void;
  /**
   * Drawn as a layer over its parent rather than over the whole app: for a
   * page shown as a sheet, where positions come back measured from the sheet
   * and a full-screen overlay marked everything too high by the sheet's top.
   * The parent should fill the page; the tip sits as its last child.
   */
  inline?: boolean;
}) {
  const registry = useContext(TourContext);
  const window = useWindowDimensions();
  // Inline, the layer's own size; otherwise the screen's.
  const [area, setArea] = useState<{ width: number; height: number } | null>(null);
  const screenWidth = inline && area ? area.width : window.width;
  const screenHeight = inline && area ? area.height : window.height;
  // Targets are placed relative to the overlay itself, wherever it starts.
  const overlayRef = useRef<View>(null);
  const reduceMotion = useReducedMotion();
  // -1 is the welcome card, before the first step: the tour is offered, not sprung.
  const [index, setIndex] = useState(offerFirst ? -1 : 0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState<number | null>(null);
  const intro = index < 0;
  const step: { target?: TourTargetId; title: string; body: string; page?: TourPage } | undefined = intro
    ? {
        title: t('Welcome home!'),
        body: speaker
          ? t('This is where {pet} lives. Want a quick look around?', { pet: speaker })
          : t('This is your new home. Want a quick look around?'),
      }
    : steps[index];

  // A step on another page opens it; the step after it comes back. Keyed on
  // the page, not the step, so moving between two steps on one page stays put.
  const page = step?.page ?? null;
  const shownPage = useRef<TourPage | null>(null);
  useEffect(() => {
    if (page === shownPage.current) return;
    shownPage.current = page;
    onPage?.(page);
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the current target is, kept current while its step shows: the
  // screen is still settling when the tour opens (the bottom bar lays out
  // last), so a single early reading can land in the wrong place. A target
  // that never appears leaves the box centred with nothing marked.
  useEffect(() => {
    if (!step) return undefined;
    let cancelled = false;
    setRect(null);
    const look = () => {
      const node = step.target ? registry?.find(step.target)?.current : undefined;
      const place = (originX: number, originY: number) =>
        node?.measureInWindow((targetX, targetY, width, height) => {
          if (cancelled || !(width > 0 && height > 0)) return;
          const x = targetX - originX;
          const y = targetY - originY;
          setRect((current) =>
            current && current.x === x && current.y === y && current.width === width && current.height === height
              ? current
              : { x, y, width, height },
          );
        });
      if (inline && overlayRef.current) overlayRef.current.measureInWindow((x, y) => place(x, y));
      else place(0, 0);
    };
    look();
    const timer = setInterval(look, 250);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [registry, step]);

  // The line types itself out, a character at a time, the way a game's text
  // box does. Instant with Reduce Motion; Next finishes a line still typing.
  const [shown, setShown] = useState(0);
  const full = step?.body ?? '';
  useEffect(() => {
    if (reduceMotion) {
      setShown(full.length);
      return undefined;
    }
    setShown(0);
    const timer = setInterval(() => {
      setShown((current) => {
        if (current >= full.length) {
          clearInterval(timer);
          return current;
        }
        return Math.min(full.length, current + TYPE_CHARS);
      });
    }, TYPE_MS);
    return () => clearInterval(timer);
  }, [full, reduceMotion]);
  const typing = shown < full.length;

  // The corner brackets blink in steps, not a smooth pulse: on, off, on.
  const [blink, setBlink] = useState(true);
  useEffect(() => {
    if (reduceMotion) return undefined;
    const timer = setInterval(() => setBlink((on) => !on), 450);
    return () => clearInterval(timer);
  }, [reduceMotion]);

  const finish = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    onDone();
  }, [onDone]);

  if (!step) return null;
  const last = index === steps.length - 1;
  const next = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (typing) return setShown(full.length);
    if (last) return finish();
    setIndex(index + 1);
  };

  // The box sits on the far side of the target from the nearest screen edge.
  // Always placed by its top (measured height, for a box above its target):
  // a bottom offset is measured from a different edge inside a web overlay.
  const below = rect ? rect.y + rect.height / 2 < screenHeight / 2 : false;
  const height = cardHeight ?? 0;
  const width = Math.min(screenWidth - 32, 420);
  const left = (screenWidth - width) / 2;
  const top = rect
    ? below
      ? rect.y + rect.height + MARK_PAD + BOX_GAP
      : rect.y - MARK_PAD - BOX_GAP - height
    : screenHeight * 0.35;
  const boxTop = Math.max(24, Math.min(top, screenHeight - height - 24));
  // The pointer between box and target, kept inside the box's edges.
  const pointerX = rect ? Math.max(left + 18, Math.min(rect.x + rect.width / 2 - POINTER / 2, left + width - 18 - POINTER * 2)) : null;

  const layer = (
      <View
        ref={overlayRef}
        collapsable={false}
        style={inline ? styles.inlineOverlay : styles.overlay}
        onLayout={inline ? (event) => setArea({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height }) : undefined}
        testID="first-run-tour"
      >
        {/* The dim, in four panels round the target rather than one sheet over
            everything, so the thing being shown stays in its own full colour. */}
        {rect ? (
          <>
            <View pointerEvents="none" style={[styles.dim, { left: 0, right: 0, top: 0, height: Math.max(0, rect.y - MARK_PAD) }]} />
            <View pointerEvents="none" style={[styles.dim, { left: 0, right: 0, top: rect.y + rect.height + MARK_PAD, bottom: 0 }]} />
            <View
              pointerEvents="none"
              style={[styles.dim, { left: 0, width: Math.max(0, rect.x - MARK_PAD), top: rect.y - MARK_PAD, height: rect.height + MARK_PAD * 2 }]}
            />
            <View
              pointerEvents="none"
              style={[styles.dim, { left: rect.x + rect.width + MARK_PAD, right: 0, top: rect.y - MARK_PAD, height: rect.height + MARK_PAD * 2 }]}
            />
          </>
        ) : (
          <View pointerEvents="none" style={[styles.dim, { left: 0, right: 0, top: 0, bottom: 0 }]} />
        )}
        {rect ? (
          <View
            pointerEvents="none"
            testID="tour-ring"
            style={{
              position: 'absolute',
              left: rect.x - MARK_PAD,
              top: rect.y - MARK_PAD,
              width: rect.width + MARK_PAD * 2,
              height: rect.height + MARK_PAD * 2,
              opacity: blink ? 1 : 0.35,
            }}
          >
            <View style={[styles.corner, styles.cornerTL]} />
            <View style={[styles.corner, styles.cornerTR]} />
            <View style={[styles.corner, styles.cornerBL]} />
            <View style={[styles.corner, styles.cornerBR]} />
          </View>
        ) : null}

        {rect && pointerX !== null && cardHeight !== null ? (
          <View
            pointerEvents="none"
            style={[
              below ? styles.pointerUp : styles.pointerDown,
              { left: pointerX, top: below ? boxTop - POINTER + 1 : boxTop + height - 1 },
            ]}
          />
        ) : null}

        <View
          onLayout={(event) => setCardHeight(event.nativeEvent.layout.height)}
          style={[styles.box, { width, left, top: boxTop }, cardHeight === null && { opacity: 0 }]}
        >
          {speaker ? (
            <View style={styles.nameTag}>
              <Text style={styles.nameTagText}>{speaker.toUpperCase()}</Text>
            </View>
          ) : null}
          <Text style={styles.title} accessibilityRole="header">
            {step.title.toUpperCase()}
          </Text>
          {/* The whole line is laid out from the start (the rest invisible), so
              the box does not grow as the text types itself in. */}
          <Text style={styles.body} accessibilityLabel={full}>
            {full.slice(0, shown)}
            <Text style={styles.unshown}>{full.slice(shown)}</Text>
          </Text>
          <View style={styles.footer}>
            {intro ? (
              <View />
            ) : (
              <View style={styles.progress} accessibilityLabel={t('{step} of {total}', { step: index + 1, total: steps.length })}>
                {steps.map((_, n) => (
                  <View key={n} style={[styles.pip, n <= index && styles.pipOn]} />
                ))}
              </View>
            )}
            <View style={styles.actions}>
              {last ? null : (
                <Pressable accessibilityRole="button" accessibilityLabel={intro ? t('Maybe later') : t('Skip')} onPress={finish} hitSlop={10}>
                  <Text style={styles.skip}>{intro ? t('MAYBE LATER') : t('SKIP')}</Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={intro ? t('Show me around') : last ? t("Let's go") : t('Next')}
                onPress={next}
                style={({ pressed }) => [styles.next, pressed && retroPressed]}
              >
                <Text style={styles.nextLabel}>{intro ? t('SHOW ME') : last ? t("LET'S GO") : t('NEXT')}</Text>
                {/* A drawn arrowhead, not a ▶ character: iOS draws that as an emoji. */}
                {last ? null : <View style={styles.nextArrow} />}
              </Pressable>
            </View>
          </View>
        </View>
      </View>
  );
  return inline ? (
    layer
  ) : (
    <Modal transparent animationType="fade" visible onRequestClose={finish} statusBarTranslucent>
      {layer}
    </Modal>
  );
}

/** Space between the target and its corner brackets, and the box. */
const MARK_PAD = 7;
const BOX_GAP = 16;
/**
 * The typed-out line's pace: two letters a frame, about 125 a second. One
 * letter every 18ms read slowly, and a timer cannot usefully tick faster than
 * a frame, so the speed comes from letters per tick.
 */
const TYPE_MS = 16;
const TYPE_CHARS = 2;
/** The pointer triangle's half-width. */
const POINTER = 9;
const CORNER = 14;
const CORNER_WEIGHT = 4;

const styles = themedStyles(() => ({
  overlay: { flex: 1 },
  inlineOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 1000, elevation: 1000 },
  dim: { position: 'absolute', backgroundColor: 'rgba(20, 15, 11, 0.66)' },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: world.surface },
  cornerTL: { left: 0, top: 0, borderLeftWidth: CORNER_WEIGHT, borderTopWidth: CORNER_WEIGHT },
  cornerTR: { right: 0, top: 0, borderRightWidth: CORNER_WEIGHT, borderTopWidth: CORNER_WEIGHT },
  cornerBL: { left: 0, bottom: 0, borderLeftWidth: CORNER_WEIGHT, borderBottomWidth: CORNER_WEIGHT },
  cornerBR: { right: 0, bottom: 0, borderRightWidth: CORNER_WEIGHT, borderBottomWidth: CORNER_WEIGHT },
  pointerUp: {
    position: 'absolute',
    width: 0,
    height: 0,
    borderLeftWidth: POINTER,
    borderRightWidth: POINTER,
    borderBottomWidth: POINTER,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: world.ink,
  },
  pointerDown: {
    position: 'absolute',
    width: 0,
    height: 0,
    borderLeftWidth: POINTER,
    borderRightWidth: POINTER,
    borderTopWidth: POINTER,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: world.ink,
  },
  box: {
    position: 'absolute',
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 14,
    backgroundColor: world.surface,
    borderWidth: RETRO_BORDER_WIDTH,
    borderColor: world.ink,
    borderRadius: RETRO_RADIUS,
    ...retroShadow,
    shadowOffset: { width: 4, height: 4 },
  },
  nameTag: {
    position: 'absolute',
    top: -16,
    left: 12,
    paddingHorizontal: 10,
    paddingVertical: 3,
    backgroundColor: world.accent,
    borderWidth: RETRO_BORDER_WIDTH,
    borderColor: world.ink,
    borderRadius: RETRO_RADIUS,
  },
  nameTagText: { fontFamily: fonts.pixelBold, fontSize: 17, letterSpacing: 1, color: world.surface },
  title: { fontFamily: fonts.pixelBold, fontSize: 23, letterSpacing: 1, color: world.ink, marginBottom: 6 },
  body: { fontFamily: fonts.pixel, fontSize: 21, lineHeight: 29, color: world.ink },
  unshown: { color: 'transparent' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  progress: { flexDirection: 'row', gap: 5 },
  pip: { width: 9, height: 9, borderWidth: 2, borderColor: world.ink, backgroundColor: 'transparent' },
  pipOn: { backgroundColor: world.ink },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  skip: { fontFamily: fonts.pixel, fontSize: 20, letterSpacing: 1, color: world.inkSoft },
  next: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    backgroundColor: world.accent,
    borderWidth: RETRO_BORDER_WIDTH,
    borderColor: world.ink,
    borderRadius: RETRO_RADIUS,
    ...retroShadow,
  },
  nextArrow: {
    width: 0,
    height: 0,
    marginLeft: 8,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 9,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: world.surface,
  },
  nextLabel: { fontFamily: fonts.pixelBold, fontSize: 20, letterSpacing: 1, color: world.surface },
}));
