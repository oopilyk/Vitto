// AsyncStorage's native module is absent under jest; its published mock stands in.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// The Keychain, as a plain map: the native module is not there under jest.
jest.mock('expo-secure-store', () => {
  const items = new Map();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
    __items: items,
    getItemAsync: jest.fn(async (key) => (items.has(key) ? items.get(key) : null)),
    setItemAsync: jest.fn(async (key, value) => {
      items.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key) => {
      items.delete(key);
    }),
  };
});

// expo-video's native player is absent under jest. The stand-in keeps what a
// test can observe: which clip was asked for, and how it was set to play.
jest.mock('expo-video', () => {
  const { View } = require('react-native');
  return {
    useVideoPlayer: (source, setup) => {
      const player = { source, loop: false, muted: false, audioMixingMode: 'auto', playing: false, play: () => {}, pause: () => {}, addListener: () => ({ remove: () => {} }) };
      setup?.(player);
      return player;
    },
    VideoView: (props) => require('react').createElement(View, { testID: 'pet-video', ...props }),
  };
});

// expo-audio's native player is absent under jest; the music stays silent.
jest.mock('expo-audio', () => ({
  setAudioModeAsync: () => Promise.resolve(),
  createAudioPlayer: () => ({ volume: 1, play: () => {}, pause: () => {}, replace: () => {}, addListener: () => ({ remove: () => {} }) }),
}));

// expo-speech-recognition's native recogniser is absent under jest. The stand-in
// records what was started and lets a test play events back through `__emit`.
jest.mock('expo-speech-recognition', () => {
  const React = require('react');
  const listeners = new Map();
  const module = {
    isRecognitionAvailable: () => true,
    supportsOnDeviceRecognition: () => true,
    getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
    requestPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
    start: jest.fn(),
    stop: jest.fn(),
    abort: jest.fn(),
  };
  return {
    ExpoSpeechRecognitionModule: module,
    useSpeechRecognitionEvent: (name, listener) => {
      const ref = React.useRef(listener);
      ref.current = listener;
      React.useEffect(() => {
        const call = (event) => ref.current(event);
        listeners.set(name, call);
        return () => listeners.delete(name);
      }, [name]);
    },
    __emit: (name, event) => listeners.get(name)?.(event),
  };
});

// onnxruntime's native engine is absent under jest: the pet's voice never loads
// (its model is never downloaded there either), so the stand-in only has to exist.
jest.mock('onnxruntime-react-native', () => ({
  InferenceSession: { create: () => Promise.reject(new Error('no onnxruntime under jest')) },
  Tensor: function Tensor() {},
}));

// The app's own iOS defaults (Settings), absent under jest: kept in memory so a
// test can read back what was written (the language picker writes AppleLanguages).
jest.mock('react-native/Libraries/Settings/NativeSettingsManager', () => {
  const values = {};
  return {
    __esModule: true,
    default: {
      getConstants: () => ({ settings: values }),
      setValues: (next) => Object.assign(values, next),
      deleteValues: (keys) => keys.forEach((key) => delete values[key]),
    },
  };
});
