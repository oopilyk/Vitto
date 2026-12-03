import { View } from 'react-native';
import { PlusPaywall, type PlusReason } from '../components/PlusPaywall';
import { layout } from '../theme';

interface Props {
  /** The dev account is Plus whatever the store says; the paywall says so instead of selling it. */
  isDevAccount?: boolean;
  /** The Plus feature they reached for, which the page leads with. */
  reason?: PlusReason;
  /** Called with the new tier after a purchase, restore or cancel, so the app unlocks at once. */
  onTierChange: (tier: 'free' | 'plus') => void;
  /** After a successful purchase (not a restore). */
  onPurchased?: () => void;
  onClose: () => void;
}

/**
 * Vitto Plus as a screen of its own, from Settings and from each Plus feature
 * someone reaches for (the camera, the chat's daily limit, a personality...).
 * The same paywall onboarding shows at its third step (see PlusPaywall).
 */
export function PlusScreen({ isDevAccount, reason, onTierChange, onPurchased, onClose }: Props) {
  return (
    <View style={layout.screen}>
      <PlusPaywall isDevAccount={isDevAccount} reason={reason} onTierChange={onTierChange} onPurchased={onPurchased} onClose={onClose} />
    </View>
  );
}
