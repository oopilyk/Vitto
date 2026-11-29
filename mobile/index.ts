// First, before anything else is loaded: it decides the app's language (see the file).
import './src/i18n/boot';
import { registerRootComponent } from 'expo';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);

// SCREENSHOT HACK: revert
require('react-native').LogBox.ignoreAllLogs();
