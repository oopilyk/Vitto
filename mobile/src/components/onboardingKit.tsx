import { useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type TextStyle } from 'react-native';
import { FitText } from './FitText';
import { DoneTextInput, keypadWithoutReturn } from './ui';
import { colors, getColorScheme, themedStyles } from '../theme';

/**
 * The look of everything before you're in the app: sign-up, sign-in and
 * onboarding share it, so the first screens read as one flow. A soft, rounded
 * face set big, clean surfaces, and the app's coral for "go" and "chosen".
 */

/** The rounded face (Rubik), loaded by App before anything draws. */
export const ONB_FONT = {
  regular: 'Rubik_400Regular',
  medium: 'Rubik_500Medium',
  semibold: 'Rubik_600SemiBold',
  bold: 'Rubik_700Bold',
};

/**
 * How far the phone's text size may grow type before you're in the app, as a
 * multiple of its own size. Uncapped, the largest accessibility sizes (about
 * 3x) broke "companion" mid-word, pushed the pets and the button off a small
 * phone and cut the button's label. 2x still grows body text a long way;
 * titles, buttons and fields, already set big, stop sooner.
 */
export const ONB_TEXT_SCALE = 2;
export const ONB_TITLE_SCALE = 1.5;

/**
 * Clean white, soft greys and the app's coral, in the manner of the best pet
 * apps. Dark mode keeps the shapes and the coral and swaps the greys for the
 * app's dark surfaces. (`green` is the accent: named before it turned coral.)
 */
export const onboardingPalette = () =>
  getColorScheme() === 'dark'
    ? {
        bg: colors.paper,
        text: colors.ink,
        sub: colors.muted,
        soft: colors.cardSoft,
        softEdge: colors.border,
        border: colors.hairline,
        input: colors.card,
        green: colors.coral,
        greenEdge: '#a8432f',
        greenPale: colors.selectedFill,
      }
    : {
        bg: '#ffffff',
        text: '#333333',
        sub: '#6b7785',
        soft: '#f0f0f0',
        softEdge: '#d9d9d9',
        border: '#ebebeb',
        input: '#f7f7f7',
        green: colors.coral,
        greenEdge: '#b34a35',
        greenPale: colors.selectedFill,
      };

/** The big pill button with a pressable ledge: coral to go on, grey for the quieter choice. */
export function OnbButton({
  label,
  onPress,
  disabled,
  busy,
  tone = 'primary',
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: 'primary' | 'secondary';
}) {
  const primary = tone === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || busy) }}
      disabled={disabled || busy}
      // As the app's own buttons: an action closes the keyboard.
      onPress={() => { Keyboard.dismiss(); onPress(); }}
      style={({ pressed }) => [
        kit.button,
        primary ? kit.buttonPrimary : kit.buttonSecondary,
        disabled && (primary ? kit.buttonPrimaryOff : kit.buttonSecondaryOff),
        pressed && kit.buttonPressed,
      ]}
    >
      {/* A long label shrinks rather than ending in "…". */}
      <FitText
        style={[kit.buttonLabel, primary ? kit.buttonLabelPrimary : kit.buttonLabelSecondary]}
        minScale={0.6}
        maxFontSizeMultiplier={ONB_TITLE_SCALE}
      >
        {busy ? '…' : label}
      </FitText>
    </Pressable>
  );
}

/**
 * A soft grey field. Big centred type by default (one answer a page); `form`
 * sets it left-aligned and a little smaller, for a form of several fields.
 */
export function OnbInput({ form, placeholder, ...props }: TextInputProps & { form?: boolean }) {
  const style = [kit.input, form && kit.inputForm, props.style];
  // A paragraph box keeps the native placeholder: it starts at the top-left
  // and wraps, which is what a paragraph's hint should do.
  if (props.multiline) {
    return <TextInput maxFontSizeMultiplier={ONB_TEXT_SCALE} placeholderTextColor={onboardingPalette().sub} placeholder={placeholder} {...props} style={style} />;
  }
  // One-line boxes draw their hint themselves. iOS drew the native placeholder
  // of a centred number field with its letters spread wide apart and cut off
  // ("T y p e  i t  h e r e , e . g ."); plain text over the empty box cannot.
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  // Spacing round the box belongs to the wrapper, not the field: the hint is
  // laid over the wrapper, so a margin left on the field put the box lower than
  // the hint (the code box's 26pt top margin floated its "000000" 13pt high).
  const outer: TextStyle = {};
  const inner: TextStyle = {};
  for (const [key, value] of Object.entries(flat)) {
    ((/^margin/.test(key) || key === 'alignSelf' || key === 'flex' ? outer : inner) as Record<string, unknown>)[key] = value;
  }
  const inset = (Number(flat.paddingHorizontal ?? flat.padding ?? 0) || 0) + (Number(flat.borderWidth ?? 0) || 0);
  const empty = !props.value;
  // iOS puts the caret of an empty centred field where its placeholder starts,
  // and lays even an invisible placeholder out spread wide, so the caret sat
  // well left of the hint ("|     Your name"). There, the field gets no
  // placeholder and, while empty, its hint's width as extra right padding:
  // the caret, centred in what is left, lands on the hint's first letter.
  const caretToHint = Platform.OS === 'ios' && flat.textAlign === 'center' && Boolean(placeholder);
  const [hintWidth, setHintWidth] = useState(0);
  const Input = keypadWithoutReturn(props.keyboardType) ? DoneTextInput : TextInput;
  const field: TextStyle =
    caretToHint && empty ? { ...inner, paddingRight: (Number(inner.paddingRight ?? inner.paddingHorizontal ?? 0) || 0) + hintWidth } : inner;
  return (
    <View style={[kit.inputBox, outer]}>
      {/* The native placeholder stays for VoiceOver, drawn invisible. A number
          pad has no key to close it, so it brings a Done bar. */}
      <Input
        maxFontSizeMultiplier={ONB_TITLE_SCALE}
        placeholder={caretToHint ? undefined : placeholder}
        placeholderTextColor="transparent"
        accessibilityLabel={caretToHint ? (props.accessibilityLabel ?? placeholder) : undefined}
        {...props}
        style={field}
      />
      {placeholder && empty ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, kit.hintBox, { paddingHorizontal: inset }]}>
          <FitText
            maxFontSizeMultiplier={ONB_TITLE_SCALE}
            onTextLayout={(event) => {
              const width = event.nativeEvent.lines[0]?.width ?? 0;
              setHintWidth((current) => (Math.abs(current - width) < 0.5 ? current : width));
            }}
            style={[
              kit.hint,
              // The field's own letter spacing too: iOS puts the caret where its
              // invisible placeholder starts, so a hint drawn narrower than it sat
              // to one side of the caret.
              { fontFamily: flat.fontFamily, fontSize: flat.fontSize, letterSpacing: flat.letterSpacing, textAlign: flat.textAlign ?? 'left' },
            ]}
          >
            {placeholder}
          </FitText>
        </View>
      ) : null}
    </View>
  );
}

/** Shared type and surfaces, for screens built from the kit. */
export const onboardingText = themedStyles(() => {
  const F = onboardingPalette();
  return {
    screen: { flex: 1, backgroundColor: F.bg },
    eyebrow: {
      fontFamily: ONB_FONT.medium,
      fontSize: 14,
      lineHeight: 20,
      letterSpacing: 1.6,
      textTransform: 'uppercase',
      color: F.sub,
    },
    title: { fontFamily: ONB_FONT.bold, fontSize: 30, lineHeight: 36, color: F.text, marginTop: 8 },
    sub: { fontFamily: ONB_FONT.regular, fontSize: 16, lineHeight: 22, color: F.sub, marginTop: 6 },
    label: { fontFamily: ONB_FONT.medium, fontSize: 15, lineHeight: 20, color: F.text, marginBottom: 8 },
    labelHint: { fontFamily: ONB_FONT.regular, color: F.sub },
    body: { fontFamily: ONB_FONT.regular, fontSize: 15, lineHeight: 21, color: F.sub },
    link: { fontFamily: ONB_FONT.medium, fontSize: 16, lineHeight: 21, color: F.sub, textAlign: 'center' },
    linkStrong: { fontFamily: ONB_FONT.semibold, color: F.green },
    error: { fontFamily: ONB_FONT.medium, fontSize: 14, lineHeight: 19, color: colors.danger },
    success: { fontFamily: ONB_FONT.medium, fontSize: 14, lineHeight: 19, color: colors.mintDeep },
    /** A soft rounded panel, for a short list or a notice. */
    card: { borderRadius: 22, borderWidth: 2, borderColor: F.border, backgroundColor: F.input, padding: 18 },
  };
});

const kit = themedStyles(() => {
  const F = onboardingPalette();
  return {
    button: { height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 5 },
    buttonPrimary: { backgroundColor: F.green, borderBottomColor: F.greenEdge },
    buttonPrimaryOff: { opacity: 0.5 },
    buttonSecondary: { backgroundColor: F.soft, borderBottomColor: F.softEdge },
    buttonSecondaryOff: { opacity: 0.6 },
    buttonPressed: { borderBottomWidth: 1, marginTop: 4, height: 52 },
    buttonLabel: { fontFamily: ONB_FONT.medium, fontSize: 20, lineHeight: 26, paddingHorizontal: 12, textAlign: 'center' },
    buttonLabelPrimary: { color: '#ffffff' },
    buttonLabelSecondary: { color: F.sub },
    input: {
      alignSelf: 'stretch',
      height: 58,
      borderRadius: 22,
      borderWidth: 2,
      borderColor: F.border,
      backgroundColor: F.input,
      paddingHorizontal: 18,
      fontFamily: ONB_FONT.medium,
      fontSize: 20,
      color: F.text,
      textAlign: 'center',
    },
    inputForm: { height: 54, fontSize: 17, textAlign: 'left' },
    inputBox: { alignSelf: 'stretch' },
    hintBox: { justifyContent: 'center' },
    hint: { color: F.sub },
  };
});
