import renderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import { ImportWorkoutsScreen } from '../screens/ImportWorkoutsScreen';

const CSV = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
2024-03-05 18:02:11,Push Day,1h,Bench Press (Barbell),W,95,10,0,0,,,
2024-03-05 18:02:11,Push Day,1h,Bench Press (Barbell),1,185,5,0,0,,,
2024-03-07 18:00:00,Pull Day,50m,Barbell Row,1,135,8,0,0,,,
`;

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///strong.csv' }] })),
}));
jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation(() => ({ text: async () => mockCsv.value })),
}));
const mockCsv = { value: '' };

const texts = (tree: renderer.ReactTestRenderer) => tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));
const press = (tree: renderer.ReactTestRenderer, label: string) =>
  act(async () => {
    tree.root.find((node) => node.props.accessibilityLabel === label || (node.props.onPress && texts(tree).includes(label) && node.findAllByType(Text).some((text) => [text.props.children].flat().join('') === label))).props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe('importing workouts', () => {
  it('previews the file, asks for the unit it does not state, and imports', async () => {
    mockCsv.value = CSV;
    const onImport = jest.fn(async () => ({ added: 2, alreadyThere: 0 }));
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ImportWorkoutsScreen unit="lb" onImport={onImport} onClose={() => {}} />);
    });
    await press(tree, 'Choose CSV file');
    expect(texts(tree)).toEqual(expect.arrayContaining(['2 workouts from Strong', '1 warm-up set left out', 'The weights in this file are in:']));
    await press(tree, 'Import 2 workouts');
    expect(onImport).toHaveBeenCalledWith(expect.objectContaining({ source: 'strong', unitStated: false }));
    expect(texts(tree)).toContain('2 workouts imported');
    tree.unmount();
  });

  it('reads the browser’s own file on the web, without expo-file-system', async () => {
    const picker = jest.requireMock('expo-document-picker') as { getDocumentAsync: jest.Mock };
    const { File } = jest.requireMock('expo-file-system') as { File: jest.Mock };
    File.mockClear();
    picker.getDocumentAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'blob:x', file: { text: async () => CSV } }] });
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ImportWorkoutsScreen unit="lb" onImport={jest.fn()} onClose={() => {}} />);
    });
    await press(tree, 'Choose CSV file');
    expect(texts(tree)).toContain('2 workouts from Strong');
    expect(File).not.toHaveBeenCalled();
    tree.unmount();
  });

  it('says so when the file is not a workout export', async () => {
    mockCsv.value = 'name,calories\nApple,95\n';
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<ImportWorkoutsScreen unit="lb" onImport={jest.fn()} onClose={() => {}} />);
    });
    await press(tree, 'Choose CSV file');
    expect(texts(tree).some((line) => line.startsWith('This doesn’t look like a workout export'))).toBe(true);
    tree.unmount();
  });
});
