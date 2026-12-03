import { describe as describeFresh, expect as expectFresh, it as itFresh } from 'vitest';
import { isDevAccount as isDev, isFreshStartAccount } from './devAccess';

describeFresh('fresh-start test accounts', () => {
  itFresh('match the test address however it is typed, and nothing else', () => {
    expectFresh(isFreshStartAccount('kli95@jh.edu')).toBe(true);
    expectFresh(isFreshStartAccount('  KLI95@JH.edu ')).toBe(true);
    expectFresh(isFreshStartAccount('kyleli2220@gmail.com')).toBe(false);
    expectFresh(isFreshStartAccount('kyleyli2005@gmail.com')).toBe(false);
    expectFresh(isFreshStartAccount(null)).toBe(false);
    // A test account is not a dev account: it should look like any new user.
    expectFresh(isDev('kli95@jh.edu')).toBe(false);
  });
});
