import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  type FriendOverview,
  type FriendProfileSummary,
  type FriendRequest,
  errorMessage,
  otherPartyId,
  partitionFriendRequests,
  relationToUser,
  reactionReceived,
  type FriendReaction,
  type BlockedUser,
} from '@vitto/core';
import { formatLastActive } from '../components/FriendPetCard';
import { askReportOrBlock } from '../components/safetyActions';
import { friendsService, MIN_SEARCH_LENGTH } from '../services/friendsService';
import { CarePartnerCard, type CarePartnerProps } from '../components/CarePartnerCard';
import { FriendListRow } from '../components/FriendListRow';
import { ErrorText, Field, PrimaryButton, Mark } from '../components/ui';
import { friendsPalette } from '../friendsTheme';
import { colors, fonts, layout, themedStyles } from '../theme';
import { t, tx } from '../i18n';

interface Props {
  currentUserId: string;
  onClose: () => void;
  onOpenFriendPet: (friendUserId: string, friendUserIds: string[]) => void;
  /**
   * Care partners: two accounts raising one pet. Absent in local mode and when
   * signed out, which hides the card. Moved here from Profile -- the other
   * people in the pet's life all live on this screen now.
   */
  carePartner?: CarePartnerProps;
  /** Land with the "Join a partner's pet" code field already open. */
  openJoin?: boolean;
  /**
   * Announces a username claimed here, so the rest of the app can show it
   * without waiting for a reload. This screen writes it; nobody else does.
   */
  onUsernameChange?: (username: string) => void;
}

const HOME_INDICATOR_INSET = Platform.OS === 'ios' ? 24 : 12;
/** Waits for a pause in typing before hitting the search RPC. */
const SEARCH_DEBOUNCE_MS = 350;

/**
 * How another person is named anywhere in the app: by their handle.
 *
 * The handle is the identity — unique, chosen, and the thing you typed to find
 * them. A display name is neither unique nor reliable, so leading with it meant
 * two accounts could both read as "Kyle" and the person you searched for was
 * named differently once you were friends. It is only the fallback for someone
 * who has not claimed a handle yet.
 */
const nameFor = (profile: FriendProfileSummary | undefined, fallbackId: string): string =>
  (profile?.username ? `@${profile.username}` : profile?.displayName) || fallbackId;

const handleFor = (profile: FriendProfileSummary): string => nameFor(profile, profile.id);

/** The pet you raise with this person, if they are a current care partner on it. */
const sharedPetWith = (carePartner: CarePartnerProps | undefined, userId: string): string | undefined =>
  carePartner?.members.some((member) => member.userId === userId && !member.leftAt) ? carePartner.petName : undefined;

export function FriendsScreen({ currentUserId, onClose, onOpenFriendPet, carePartner, openJoin, onUsernameChange }: Props) {
  // The app's appearance, not the clock: with Light chosen this page is light at night too.
  const palette = friendsPalette();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [friends, setFriends] = useState<FriendOverview[]>([]);
  /** Reactions friends sent this week; the new ones are marked seen once shown. */
  const [reactions, setReactions] = useState<FriendReaction[]>([]);
  /** People this user has blocked, to undo it from here. */
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [requests, setRequests] = useState<FriendRequest[]>([]);
  const [profiles, setProfiles] = useState<Record<string, FriendProfileSummary>>({});

  // 'loading' while the initial fetch is in flight, `null` once loaded with no
  // username set (gates the add panel only), or the username itself.
  const [username, setUsername] = useState<string | null>(null);
  /**
   * Whether `username` has been read yet. Separate from the value because the
   * old sentinel was the literal string 'loading', which is itself a valid
   * username — and because `typeof 'loading' === 'string'`, a failed load left
   * the app believing a username was set and hid the field for choosing one.
   */
  const [usernameLoaded, setUsernameLoaded] = useState(false);
  const [usernameInput, setUsernameInput] = useState('');
  const [settingUsername, setSettingUsername] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);

  // Adding a friend is a sheet over this page, opened from the always-visible
  // "Add a friend" row or the top-right `+`, rather than a separate route --
  // the product owner wants requests and adding to live on the one friends page.
  const [showAdd, setShowAdd] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<FriendProfileSummary[] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      const [loadedFriends, loadedRequests, myUsername] = await Promise.all([
        friendsService.loadFriendsOverview(),
        friendsService.loadMyFriendRequests(),
        friendsService.getMyUsername(),
      ]);
      setFriends(loadedFriends);
      setRequests(loadedRequests);
      // Best effort: before the reactions migration is deployed the table is
      // missing, and Friends still loads.
      void friendsService
        .loadReceivedReactions()
        .then((loaded) => {
          setReactions(loaded);
          void friendsService.markReactionsSeen(loaded.filter((item) => !item.seenAt).map((item) => item.id)).catch(() => undefined);
        })
        .catch(() => setReactions([]));
      // Best effort too, for the same reason.
      void friendsService.loadBlockedUsers().then(setBlocked).catch(() => setBlocked([]));
      setUsername(myUsername);
      setUsernameLoaded(true);

      // Only incoming/outgoing need a separate profile fetch now -- accepted
      // friends carry their profile in the overview row.
      const { incoming, outgoing } = partitionFriendRequests(loadedRequests, currentUserId);
      const otherIds = [
        ...new Set([...incoming, ...outgoing].map((request) => otherPartyId(request, currentUserId))),
      ];
      const fetched = await Promise.all(otherIds.map((id) => friendsService.loadFriendProfile(id)));
      const nextProfiles: Record<string, FriendProfileSummary> = {};
      otherIds.forEach((id, index) => {
        const profile = fetched[index];
        if (profile) nextProfiles[id] = profile;
      });
      setProfiles(nextProfiles);
    } catch (cause) {
      setLoadError(errorMessage(cause, t('Could not load your friends.')));
    } finally {
      setLoading(false);
    }
  }, [currentUserId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Debounced search -- fires after the user pauses, never on every keystroke.
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const trimmed = query.trim();
    if (trimmed.length < MIN_SEARCH_LENGTH) {
      setSearchResults(null);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(() => {
      friendsService
        .searchUsersByUsername(trimmed)
        .then((results) => {
          setSearchResults(results.filter((result) => result.id !== currentUserId));
          setSearchError(null);
        })
        .catch((cause) => setSearchError(errorMessage(cause, t('Could not search for that username.'))))
        .finally(() => setSearching(false));
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [query, currentUserId]);

  const saveUsername = async () => {
    setSettingUsername(true);
    setUsernameError(null);
    try {
      await friendsService.setMyUsername(usernameInput);
      const saved = usernameInput.trim().toLowerCase();
      setUsername(saved);
      setUsernameLoaded(true);
      setUsernameInput('');
      // The Profile screen reads the handle off the loaded profile, which this
      // screen does not own. Without telling it, a freshly chosen username only
      // showed up there after a reload.
      onUsernameChange?.(saved);
    } catch (cause) {
      setUsernameError(errorMessage(cause, t('Could not save your username.')));
    } finally {
      setSettingUsername(false);
    }
  };

  const runAction = async (id: string, action: () => Promise<void>) => {
    setPendingActionId(id);
    setActionError(null);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setActionError(errorMessage(cause, t('That did not go through.')));
    } finally {
      setPendingActionId(null);
    }
  };

  /** Puts the add sheet away, with a clean search for next time. */
  const closeAdd = () => {
    setShowAdd(false);
    setQuery('');
  };

  const { incoming, outgoing } = partitionFriendRequests(requests, currentUserId);
  // Newest friendship first: it matches the "recent" feel of the Snapchat
  // reference, and needs no locale-aware name compare to stay stable.
  const sortedFriends = useMemo(
    () => [...friends].sort((a, b) => Date.parse(b.friendsSince) - Date.parse(a.friendsSince)),
    [friends],
  );
  const acceptedIds = sortedFriends.map((friend) => friend.friendId);
  const hasUsername = usernameLoaded && username !== null;

  return (
    <View style={[layout.screen, { backgroundColor: palette.screenBg }]}>
      <View style={[styles.topbar, { borderBottomColor: palette.divider }]}>
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8} style={styles.back}>
          <Text style={styles.backMark}>‹</Text>
          <Text style={[styles.backLabel, { color: palette.secondaryText }]}>{tx('back to the screen with your pet', 'Pet')}</Text>
        </Pressable>
        <Text style={[styles.topTitle, { color: palette.primaryText }]}>{t('Friends')}</Text>
        {/* Balances the back button so the title stays centred. */}
        <View style={styles.topbarSpacer} />
      </View>

      {loading ? (
        <View style={[layout.screen, styles.center, { backgroundColor: palette.screenBg }]}>
          <ActivityIndicator color={colors.coral} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.body, { paddingBottom: 40 + HOME_INDICATOR_INSET }]}
          keyboardShouldPersistTaps="handled"
          // The search box and its results sit above the keyboard: iOS insets
          // the list by the keyboard's height, so the results can be scrolled
          // into view, and a drag down puts the keyboard away.
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="interactive"
        >
          {/* Always the first thing on the page: adding someone is what people come here for. */}
          {loadError ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Add a friend')}
              onPress={() => setShowAdd(true)}
              style={({ pressed }) => [styles.addFriend, pressed && { opacity: 0.8 }]}
              testID="add-friend"
            >
              <Mark kind="plus" size={16} weight={2.4} color="#fff" />
              <Text style={styles.addFriendLabel}>{t('Add a friend')}</Text>
            </Pressable>
          )}

          {carePartner ? <CarePartnerCard carePartner={carePartner} openJoin={openJoin} palette={palette} /> : null}

          {reactions.length > 0 && !loadError ? (
            <View style={[styles.card, { backgroundColor: palette.rowBg, borderColor: palette.divider }]} testID="received-reactions">
              <Text style={[styles.cardTitle, { color: palette.secondaryText }]}>{t('Cheers for you')}</Text>
              {reactions.slice(0, 8).map((item) => {
                const from = friends.find((friend) => friend.friendId === item.fromUserId);
                return (
                  <View key={item.id} style={styles.reactionRow}>
                    {!item.seenAt ? <View style={styles.reactionNew} accessibilityLabel={tx('a reaction you have not seen yet', 'New')} /> : null}
                    <Text style={[styles.reactionText, { color: palette.primaryText }]}>
                      {reactionReceived(item.kind, from ? handleFor(from.profile) : t('A friend'))}
                      <Text style={{ color: palette.secondaryText }}>{`  ·  ${formatLastActive(item.createdAt)}`}</Text>
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}

          {loadError ? (
            <View style={[styles.card, { backgroundColor: palette.rowBg, borderColor: palette.divider }]}>
              <ErrorText>{loadError}</ErrorText>
              <Pressable accessibilityRole="button" onPress={() => void refresh()} hitSlop={8}>
                <Text style={styles.link}>{t('Try again')}</Text>
              </Pressable>
            </View>
          ) : (
            <>
              {incoming.length > 0 ? (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: palette.secondaryText }]}>{t('Requests')}</Text>
                  {incoming.map((request) => {
                    const otherId = otherPartyId(request, currentUserId);
                    const name = nameFor(profiles[otherId], otherId);
                    return (
                      <View
                        key={request.id}
                        style={[
                          styles.banner,
                          { backgroundColor: palette.bannerBg, borderColor: palette.bannerBorder },
                        ]}
                      >
                        <Text style={[styles.bannerText, { color: palette.bannerText }]} numberOfLines={2}>
                          {t('{name} wants to be friends', { name })}
                        </Text>
                        <View style={styles.bannerActions}>
                          <Pressable
                            accessibilityRole="button"
                            disabled={pendingActionId === request.id}
                            onPress={() =>
                              void runAction(request.id, () => friendsService.acceptFriendRequest(request.id))
                            }
                            hitSlop={8}
                          >
                            <Text style={[styles.link, styles.accept]}>{t('Accept')}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={pendingActionId === request.id}
                            onPress={() =>
                              void runAction(request.id, () => friendsService.declineFriendRequest(request.id))
                            }
                            hitSlop={8}
                          >
                            <Text style={[styles.link, styles.decline]}>{t('Decline')}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('Report or block {name}', { name })}
                            disabled={pendingActionId === request.id}
                            onPress={() => askReportOrBlock({ userId: otherId, name, onBlocked: () => void refresh() })}
                            hitSlop={8}
                          >
                            <Text style={[styles.link, { color: palette.secondaryText }]}>{tx('button: report this person', 'Report')}</Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              <ErrorText>{actionError}</ErrorText>

              <View style={styles.section}>
                <Text style={[styles.sectionLabel, { color: palette.secondaryText }]}>
                  {sortedFriends.length > 0 ? t('Your friends · {count}', { count: sortedFriends.length }) : t('Your friends')}
                </Text>
                {sortedFriends.length === 0 ? (
                  <View style={[styles.card, { backgroundColor: palette.rowBg, borderColor: palette.divider }]}>
                    <Text style={[styles.emptyTitle, { color: palette.primaryText }]}>{t('No friends yet')}</Text>
                    <Text style={[styles.emptyBody, { color: palette.secondaryText }]}>
                      {t('Add friends by username to see how their pets are doing. They see your pet the same way — never what you logged.')}
                    </Text>
                  </View>
                ) : (
                  sortedFriends.map((friend) => (
                    <FriendListRow
                      key={friend.friendId}
                      friend={friend}
                      palette={palette}
                      onPress={() => onOpenFriendPet(friend.friendId, acceptedIds)}
                      onLongPress={() =>
                        askReportOrBlock({
                          userId: friend.friendId,
                          name: handleFor(friend.profile),
                          onBlocked: () => void refresh(),
                          onUnfriended: () => void refresh(),
                          sharedPet: sharedPetWith(carePartner, friend.friendId),
                        })
                      }
                    />
                  ))
                )}
              </View>

              {blocked.length > 0 ? (
                <View style={styles.section} testID="blocked-users">
                  <Text style={[styles.sectionLabel, { color: palette.secondaryText }]}>{tx('heading: people you have blocked', 'Blocked')}</Text>
                  {blocked.map((person) => {
                    const label = person.username ? `@${person.username}` : t('Someone');
                    return (
                      <View key={person.userId} style={[styles.banner, { backgroundColor: palette.rowBg, borderColor: palette.divider }]}>
                        <Text style={[styles.bannerText, { color: palette.primaryText }]} numberOfLines={1}>
                          {label}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('Unblock {name}', { name: label })}
                          disabled={pendingActionId === person.userId}
                          onPress={() => void runAction(person.userId, () => friendsService.unblockUser(person.userId))}
                          hitSlop={8}
                        >
                          <Text style={[styles.link, styles.accept]}>{t('Unblock')}</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {outgoing.length > 0 ? (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: palette.secondaryText }]}>{tx('heading: friend requests you sent that are not answered yet', 'Pending')}</Text>
                  {outgoing.map((request) => {
                    const otherId = otherPartyId(request, currentUserId);
                    return (
                      <View
                        key={request.id}
                        style={[styles.pendingRow, { borderColor: palette.divider }]}
                      >
                        <Text style={[styles.pendingName, { color: palette.secondaryText }]} numberOfLines={1}>
                          {nameFor(profiles[otherId], otherId)}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          disabled={pendingActionId === request.id}
                          onPress={() =>
                            void runAction(request.id, () => friendsService.cancelOrUnfriend(request.id))
                          }
                          hitSlop={8}
                        >
                          <Text style={styles.link}>{t('Cancel')}</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      )}

      {/* Adding a friend, as a sheet over the page: the search box takes the
          keyboard straight away and everyone whose username matches lists
          under it as you type. */}
      <Modal
        visible={showAdd}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeAdd}
      >
        <View style={[styles.sheet, { backgroundColor: palette.screenBg }]} testID="add-friend-sheet">
          <View style={[styles.sheetHead, { borderBottomColor: palette.divider }]}>
            <Text style={[styles.topTitle, { color: palette.primaryText }]}>{t('Add a friend')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={tx('dismiss this screen', 'Close')} onPress={closeAdd} hitSlop={10}>
              <Text style={styles.backLabel}>{t('Done')}</Text>
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.sheetBody}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            keyboardDismissMode="interactive"
          >
            {!hasUsername ? (
              <View style={styles.gate}>
                <Text style={[styles.gateText, { color: palette.secondaryText }]}>
                  {t('Choose a username so friends can find you. Nothing else about your profile is shown.')}
                </Text>
                <Field label={t('Username')}>
                  <TextInput
                    style={layout.input}
                    value={usernameInput}
                    onChangeText={setUsernameInput}
                    placeholder={t('lowercase_letters_digits')}
                    placeholderTextColor={colors.faint}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                </Field>
                <ErrorText>{usernameError}</ErrorText>
                <PrimaryButton
                  label={settingUsername ? t('Saving...') : t('Save username')}
                  busy={settingUsername}
                  disabled={usernameInput.trim().length === 0}
                  onPress={() => void saveUsername()}
                />
              </View>
            ) : (
              <>
                <TextInput
                  style={layout.input}
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t('Search a username')}
                  placeholderTextColor={colors.faint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  returnKeyType="search"
                />
                {query.trim().length < MIN_SEARCH_LENGTH ? (
                  <Text style={[styles.empty, { color: palette.secondaryText }]}>
                    {t('Type at least {count} letters and everyone whose username matches shows here.', { count: MIN_SEARCH_LENGTH })}
                  </Text>
                ) : null}
                <ErrorText>{actionError}</ErrorText>
                {searching ? (
                  <View style={styles.searchStatus}>
                    <ActivityIndicator color={colors.coral} size="small" />
                  </View>
                ) : null}
                {searchError ? <ErrorText>{searchError}</ErrorText> : null}
                {!searching && searchResults && searchResults.length === 0 && !searchError ? (
                  <Text style={[styles.empty, { color: palette.secondaryText }]}>
                    {t('No one found with that username.')}
                  </Text>
                ) : null}
                {searchResults?.map((result) => {
                  const relation = relationToUser(requests, currentUserId, result.id);
                  return (
                    <View key={result.id} style={[styles.searchRow, { borderBottomColor: palette.divider }]}>
                      <Text style={[styles.searchName, { color: palette.primaryText }]} numberOfLines={1}>
                        {handleFor(result)}
                      </Text>
                      {relation === 'none' ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={pendingActionId === result.id}
                          onPress={() =>
                            void runAction(result.id, async () => {
                              await friendsService.sendFriendRequest(result.id);
                            })
                          }
                          hitSlop={8}
                        >
                          <Text style={styles.link}>{t('Add')}</Text>
                        </Pressable>
                      ) : (
                        <Text style={[styles.searchStatusText, { color: palette.secondaryText }]} numberOfLines={1}>
                          {relation === 'friends'
                            ? tx('you are already friends with this person', 'Friends')
                            : relation === 'outgoing'
                              ? tx('you already sent this person a friend request', 'Requested')
                              : t('Wants to be friends')}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </>
            )}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = themedStyles(() => ({
  center: { alignItems: 'center', justifyContent: 'center' },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 62,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, minWidth: 64 },
  backMark: { fontFamily: fonts.ui, fontSize: 34, lineHeight: 36, marginTop: -4, color: colors.coral },
  backLabel: { fontFamily: fonts.ui, fontSize: 17, color: colors.coral },
  topTitle: { fontFamily: fonts.ui, fontSize: 20, letterSpacing: 0 },
  topbarSpacer: { minWidth: 64 },
  addMark: { fontFamily: fonts.ui, fontSize: 28, color: colors.coral, lineHeight: 28 },
  body: { padding: 16, gap: 18 },
  reactionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  reactionNew: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.coral },
  // minWidth: a long unbroken handle wraps inside the row on web, not past it.
  reactionText: { flex: 1, minWidth: 0, fontFamily: fonts.ui, fontSize: 15, lineHeight: 21 },
  card: { borderWidth: 1, borderRadius: 12, padding: 18, gap: 10 },
  cardTitle: { fontFamily: fonts.ui, fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase' },
  gate: { gap: 4 },
  gateText: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 19 },
  section: { gap: 8 },
  sectionLabel: { fontFamily: fonts.ui, fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase' },
  empty: { fontFamily: fonts.ui, fontSize: 13, paddingVertical: 6 },
  emptyTitle: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 17, },
  emptyBody: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 19, marginBottom: 4 },
  banner: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 10,
  },
  bannerText: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, },
  bannerActions: { flexDirection: 'row', gap: 20 },
  link: { fontFamily: fonts.ui, fontSize: 13, letterSpacing: 0, color: colors.coral },
  accept: { color: colors.mintDeep },
  decline: { color: colors.coral },
  pendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    gap: 10,
  },
  pendingName: { fontFamily: fonts.ui, fontSize: 13, flexShrink: 1 },
  searchStatus: { paddingVertical: 10 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  searchName: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, flexShrink: 1 },
  searchStatusText: { fontFamily: fonts.ui, fontSize: 12, flexShrink: 0 },
  addFriend: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 15,
    backgroundColor: colors.coral,
  },
  addFriendLabel: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 16, color: '#fff' },
  sheet: { flex: 1 },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  sheetBody: { padding: 16, gap: 10 },
}));
