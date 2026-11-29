import { Text, View } from 'react-native';
import { SettingsPage } from '../components/settingsKit';
import { PrimaryButton } from '../components/ui';
import { colors, themedStyles, fonts } from '../theme';
import { t } from '../i18n';

interface Props {
  status: 'disconnected' | 'connected';
  onConnect: () => void;
  onSync: () => void;
  syncing?: boolean;
  onClose: () => void;
}

/** Apple Health, on its own page (from Profile): connect once, then sync workouts, meals, sleep and weigh-ins. */
export function AppleHealthScreen({ status, onConnect, onSync, syncing, onClose }: Props) {
  const connected = status === 'connected';
  return (
    <SettingsPage title="Apple Health" backLabel={t('Profile')} onBack={onClose}>
      <View style={styles.status}>
        <Text style={styles.statusTitle}>{connected ? t('Connected') : t('Not connected')}</Text>
        <Text style={styles.statusBody}>
          {connected
            ? t('Workouts, meals, sleep and weigh-ins from apps like Strong, MyFitnessPal or a smart scale show up here automatically. Sync to pull in the last two days now, and a year of weigh-ins the first time.')
            : t("Connect to pull in workouts, meals and weigh-ins you've already logged in Strong, MyFitnessPal, or similar apps.")}
        </Text>
      </View>
      <View style={styles.actions}>
        {connected ? (
          <PrimaryButton label={syncing ? t('Syncing...') : t('Sync now')} busy={syncing} onPress={onSync} />
        ) : (
          <PrimaryButton label={t('Connect Apple Health')} onPress={onConnect} />
        )}
      </View>
    </SettingsPage>
  );
}

const styles = themedStyles(() => ({
  status: { marginTop: 20, padding: 16, borderRadius: 12, backgroundColor: colors.cardSoft, gap: 4 },
  statusTitle: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 20, color: colors.ink },
  statusBody: { fontFamily: fonts.ui, fontSize: 15, color: colors.inkSoft, lineHeight: 21 },
  actions: { marginTop: 20 },
}));
