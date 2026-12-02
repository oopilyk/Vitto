import renderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import { PROFILE_SURVEY_DEFAULTS, type BodyProfile, type HealthEvent } from '@vitto/core';
import { FoodTrendsScreen } from '../screens/FoodTrendsScreen';
import { StepTrendsScreen } from '../screens/StepTrendsScreen';
import { SleepTrendsScreen } from '../screens/SleepTrendsScreen';

const profile = {
  age: 30, sex: 'other', heightCm: 173, weightKg: 73, heightUnit: 'cm', weightUnit: 'kg', activity: 'moderate', goal: 'maintain',
  ...PROFILE_SURVEY_DEFAULTS,
} as BodyProfile;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(12, 0, 0, 0); return d.toISOString(); };
const nutrients = { protein: true, vegetables: false, fruit: false, wholeGrains: false, fiber: false, treats: false };
const meal = (n: number): HealthEvent => ({
  id: `m${n}`, userId: 'u', occurredAt: daysAgo(n), type: 'MEAL', source: 'manual',
  metadata: { ...nutrients, loggedVia: 'manual', analysis: { foodDescription: 'Oats', grade: 'A', summary: 'Oats', confidence: 1, detectedFoods: ['oats'], macros: { calories: 1800, proteinGrams: 90, carbsGrams: 200, fatGrams: 60 }, nutrients } },
});
const steps = (n: number, count: number): HealthEvent => ({ id: `s${n}`, userId: 'u', occurredAt: daysAgo(n), type: 'STEP_ACTIVITY', source: 'healthkit', metadata: { steps: count } });
const texts = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.root.findAllByType(Text).map((t) => t.props.children));

describe('trends pages', () => {
  it('food shows the average day and the meals eaten most', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<FoodTrendsScreen events={[meal(1), meal(2)]} profile={profile} onClose={() => {}} />); });
    const all = texts(tree);
    expect(all).toContain('1,800');
    expect(all).toContain('kcal a day');
    expect(all).toContain('Eaten most');
    act(() => tree.unmount());
  });

  it('steps shows the average, best day and the run of goal days', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<StepTrendsScreen events={[steps(1, 12000), steps(2, 8000)]} stepGoal={10000} petName="Blue" miles onClose={() => {}} />); });
    const all = texts(tree);
    expect(all).toContain('10,000');
    expect(all).toContain('12,000');
    expect(all).toContain('goal day in a row');
    expect(all).toContain(' mi');
    act(() => tree.unmount());
  });

  it('sleep shows the average night, the longest and the run of full nights', () => {
    const night = (n: number, minutes: number): HealthEvent => {
      const d = new Date(); d.setDate(d.getDate() - n); d.setHours(7, 0, 0, 0);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return { id: `z${n}`, userId: 'u', occurredAt: d.toISOString(), type: 'SLEEP', source: 'healthkit', metadata: { asleepMinutes: minutes, night: key } };
    };
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<SleepTrendsScreen events={[night(0, 480), night(1, 420)]} petName="Blue" onClose={() => {}} />); });
    const all = texts(tree);
    expect(all).toContain('7h 30m');
    expect(all).toContain('8h');
    expect(all).toContain('full nights in a row');
    expect(all).toContain('2/2');
    act(() => tree.unmount());
  });
});

describe('trend bars', () => {
  it('draws every bar in the chart’s colour, softly, and the tapped one solid', () => {
    const { TrendBars } = require('../components/TrendBars');
    const { Text, View } = require('react-native');
    const day = (n: number) => new Date(2026, 10, n);
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <TrendBars bars={[{ date: day(1), value: 480 }, { date: day(2), value: 300 }]} goal={420} format={(value: number) => `${value}m`} unit="asleep" color="#123456" valueLabels />,
      );
    });
    const opacities = () =>
      tree.root
        .findAllByType(View)
        .map((node: any) => [node.props.style].flat(3).find((style: any) => style && style.backgroundColor === '#123456'))
        .filter(Boolean)
        .map((style: any) => style.opacity);
    expect(opacities()).toEqual([0.45, 0.45]);
    const texts = tree.root.findAllByType(Text).map((node: any) => [node.props.children].flat().join(''));
    expect(texts).toEqual(expect.arrayContaining(['480m', '300m']));
    expect(texts).not.toContain('goal');
    act(() => tree.root.findAll((node: any) => typeof node.props.onPress === 'function')[1]!.props.onPress());
    expect(opacities()).toEqual([0.45, 1]);
    tree.unmount();
  });
});
