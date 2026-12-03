/**
 * Which signed-in accounts see in-app development tools.
 *
 * Deliberately an allowlist of real accounts rather than a build flag: a flag
 * has to be flipped back before shipping and is therefore something that can be
 * forgotten, whereas this stays false for every other user no matter what ships.
 * The tools it gates are display-only, so this is not a security boundary —
 * anything that must be enforced belongs in RLS, not here.
 */
const DEV_ACCOUNT_EMAILS: readonly string[] = ['kyleyli2005@gmail.com'];

/** Case- and whitespace-insensitive: the same address typed differently is the same account. */
export const isDevAccount = (email: string | null | undefined): boolean =>
  email != null && DEV_ACCOUNT_EMAILS.includes(email.trim().toLowerCase());

/**
 * Test accounts that are brand new every time they sign in: the server wipes
 * them back to just-signed-up (reset_test_account, which holds the same list
 * and is what actually enforces it), and the app forgets this phone's copy and
 * every "seen it" flag, so onboarding, the tour and every first-time tip run
 * again. For walking through the app as a new user, by hand or by a QA agent.
 */
const FRESH_START_EMAILS: readonly string[] = ['kli95@jh.edu'];

export const isFreshStartAccount = (email: string | null | undefined): boolean =>
  email != null && FRESH_START_EMAILS.includes(email.trim().toLowerCase());
