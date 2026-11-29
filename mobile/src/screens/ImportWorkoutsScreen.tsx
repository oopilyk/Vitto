import { useState } from 'react';
import { Text, View } from 'react-native';
import { File } from 'expo-file-system';
import { type WeightUnit, type WorkoutImport, WorkoutImportError, errorMessage, parseWorkoutCsv } from '@vitto/core';
import { SegmentedControl, SettingsPage, SettingsSection } from '../components/settingsKit';
import { ErrorText, PrimaryButton, TextButton } from '../components/ui';
import { colors, fonts, themedStyles } from '../theme';
import { t, tn } from '../i18n';

export interface ImportResult {
  added: number;
  alreadyThere: number;
}

interface Props {
  /** What to read weights in when the file does not say. */
  unit: WeightUnit;
  /** Saves the workouts not already in the log. */
  onImport: (imported: WorkoutImport) => Promise<ImportResult>;
  onClose: () => void;
}

const sourceName = (source: WorkoutImport['source']) => (source === 'strong' ? 'Strong' : source === 'hevy' ? 'Hevy' : t('your file'));

const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Bringing workout history over from Strong or Hevy, from their CSV export.
 * The history fills in records, ranks and recent workouts; it is not care for
 * the pet, so it pays out no XP or coins (see workoutImport).
 */
export function ImportWorkoutsScreen({ unit, onImport, onClose }: Props) {
  const [text, setText] = useState<string | null>(null);
  const [fileUnit, setFileUnit] = useState<WeightUnit>(unit);
  const [preview, setPreview] = useState<WorkoutImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const read = (csv: string, readIn: WeightUnit) => {
    try {
      setPreview(parseWorkoutCsv(csv, readIn));
      setError(null);
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof WorkoutImportError ? cause.message : t('Could not read that file.'));
    }
  };

  const choose = async () => {
    setResult(null);
    setError(null);
    try {
      // Loaded here, not at the top: a build from before the picker was added
      // has no native module for it, and a top-level import would stop the
      // whole app from loading instead of just this button failing.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values', 'public.comma-separated-values-text', 'text/plain'],
        copyToCacheDirectory: true,
      });
      const asset = picked.canceled ? undefined : picked.assets[0];
      if (!asset) return;
      // In a browser the picker hands over the browser's own file, and
      // expo-file-system's File does not work there ("validatePath is not a
      // function"); on a phone there is only the uri.
      const csv = asset.file ? await asset.file.text() : await new File(asset.uri).text();
      setText(csv);
      read(csv, fileUnit);
    } catch (cause) {
      setError(errorMessage(cause, t('Could not open that file.')));
    }
  };

  const changeUnit = (next: WeightUnit) => {
    setFileUnit(next);
    if (text) read(text, next);
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await onImport(preview));
      setPreview(null);
      setText(null);
    } catch (cause) {
      setError(errorMessage(cause, t('Could not import those workouts. Try again.')));
    } finally {
      setBusy(false);
    }
  };

  const first = preview?.workouts[0];
  const last = preview?.workouts.at(-1);

  return (
    <SettingsPage title={t('Import workouts')} backLabel={t('Profile')} onBack={onClose}>
      <SettingsSection
        first
        title={t('Bring your history')}
        description={t('Your past workouts fill in your records, strength ranks and recent workouts. They don’t earn your pet XP or coins: those are for what you do from here.')}
      >
        <Text style={styles.step}>{t('Strong: Settings → Export Strong Data.')}</Text>
        <Text style={styles.step}>{t('Hevy: Profile → Settings → Export & Import Data → Export Workouts.')}</Text>
        <Text style={styles.step}>{t('Save the CSV file to Files, then choose it here.')}</Text>
      </SettingsSection>

      {preview && first && last ? (
        <View style={styles.preview} testID="import-preview">
          <Text style={styles.previewTitle}>
            {tn(preview.workouts.length, '{count} workout from {app}', '{count} workouts from {app}', { app: sourceName(preview.source) })}
          </Text>
          <Text style={styles.previewBody}>
            {first === last ? shortDate(first.startedAt) : `${shortDate(first.startedAt)} – ${shortDate(last.startedAt)}`}
          </Text>
          {preview.warmupSets > 0 ? (
            <Text style={styles.previewNote}>{tn(preview.warmupSets, '{count} warm-up set left out', '{count} warm-up sets left out')}</Text>
          ) : null}
          {!preview.unitStated ? (
            <View style={styles.unit}>
              <Text style={styles.previewNote}>{t('The weights in this file are in:')}</Text>
              <SegmentedControl
                options={[
                  { value: 'lb' as const, label: t('Pounds') },
                  { value: 'kg' as const, label: t('Kilograms') },
                ]}
                value={fileUnit}
                onChange={changeUnit}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      {result ? (
        <View style={styles.preview} testID="import-done">
          <Text style={styles.previewTitle}>{tn(result.added, '{count} workout imported', '{count} workouts imported')}</Text>
          {result.alreadyThere > 0 ? (
            <Text style={styles.previewNote}>{tn(result.alreadyThere, '{count} was already in Vitto', '{count} were already in Vitto')}</Text>
          ) : null}
        </View>
      ) : null}

      <ErrorText>{error}</ErrorText>

      <View style={styles.actions}>
        {preview ? (
          <>
            <PrimaryButton
              label={busy ? t('Importing...') : tn(preview.workouts.length, 'Import {count} workout', 'Import {count} workouts')}
              busy={busy}
              onPress={() => void confirm()}
            />
            <TextButton label={t('Choose a different file')} disabled={busy} onPress={() => void choose()} />
          </>
        ) : (
          <PrimaryButton label={t('Choose CSV file')} onPress={() => void choose()} />
        )}
      </View>
    </SettingsPage>
  );
}

const styles = themedStyles(() => ({
  step: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 21, color: colors.inkSoft, marginTop: 6 },
  preview: { marginTop: 20, padding: 16, borderRadius: 12, backgroundColor: colors.cardSoft, gap: 4 },
  previewTitle: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 18, color: colors.ink },
  previewBody: { fontFamily: fonts.ui, fontSize: 15, color: colors.inkSoft },
  previewNote: { fontFamily: fonts.ui, fontSize: 14, color: colors.faint },
  unit: { marginTop: 10, gap: 8 },
  actions: { marginTop: 20, gap: 8 },
}));
