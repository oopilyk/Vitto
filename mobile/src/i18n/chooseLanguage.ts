import { ActionSheetIOS, DevSettings, Linking, Platform, Settings } from 'react-native';
import { getLocale, LOCALES, type Locale, t } from '@vitto/core';
import { showAlert } from '../services/dialog';

/** Each language in its own name, as language pickers show them. */
export const LANGUAGE_NAME: Record<Locale, string> = { en: 'English', es: 'Español', 'zh-Hans': '简体中文' };

/**
 * Chooses the app's language from inside the app. On iOS an app's language is
 * the `AppleLanguages` it keeps in its own defaults: the same setting the
 * system Settings app writes under Settings > Vitto > Language, which iOS
 * reads when the app starts. So the choice is written there and takes effect
 * the next time Vitto opens; boot.ts picks it up like any other.
 */
export const chooseLanguage = (): void => {
  if (Platform.OS === 'web') {
    // In a browser the choice is kept in the page's storage, where boot.ts
    // looks before the browser's own languages, and the page reloads into it.
    showAlert(
      t('Language'),
      undefined,
      [
        ...LOCALES.filter((locale) => locale !== getLocale()).map((locale) => ({
          text: LANGUAGE_NAME[locale],
          onPress: () => {
            const web = globalThis as { localStorage?: Storage; location?: Location };
            try {
              web.localStorage?.setItem('vitto.lang', locale);
            } catch {
              // Storage blocked: the reload below still shows the language for this visit.
            }
            const url = new URL(web.location!.href);
            url.searchParams.set('lang', locale);
            web.location!.replace(url.toString());
          },
        })),
        { text: t('Cancel'), style: 'cancel' as const },
      ],
    );
    return;
  }
  if (Platform.OS !== 'ios') {
    void Linking.openSettings().catch(() => undefined);
    return;
  }
  const options = [...LOCALES.map((locale) => LANGUAGE_NAME[locale]), t('Cancel')];
  ActionSheetIOS.showActionSheetWithOptions(
    { title: t('Language'), options, cancelButtonIndex: options.length - 1 },
    (index) => {
      const locale = LOCALES[index];
      if (!locale || locale === getLocale()) return;
      Settings.set({ AppleLanguages: [locale] });
      if (__DEV__) {
        DevSettings.reload();
        return;
      }
      showAlert(
        LANGUAGE_NAME[locale],
        t('Close Vitto and open it again to switch to {language}.', { language: LANGUAGE_NAME[locale] }),
      );
    },
  );
};
