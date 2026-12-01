import { describe, expect, it } from 'vitest';
import {
  AILMENT_MESSAGE,
  AILMENT_PRECEDENCE,
  AILMENT_THRESHOLDS,
  DECLINE_BANDS,
  applyForcedAilment,
  assessCondition,
  assessDecline,
  type PetAilment,
  type PetDeclineStage,
} from './petCondition';
import { applyForcedForm, createPet, getPetBuild, type PetState } from './pet';

/** A pet with nothing wrong: every stat comfortably above every threshold. */
const healthyPet = (overrides: Partial<PetState> = {}): PetState => ({
  ...createPet('user-1', 'Miso'),
  health: 90,
  nutrition: 90,
  energy: 90,
  happiness: 90,
  ...overrides,
});

describe('assessCondition', () => {
  it('reports nothing wrong with a well-cared-for pet', () => {
    const condition = assessCondition(healthyPet());
    expect(condition.ailments).toEqual([]);
    expect(condition.primary).toBeNull();
    expect(condition.overlays).toEqual([]);
    expect(condition.severity).toBeCloseTo(0.1);
  });

  describe('threshold boundaries', () => {
    const cases: Array<[PetAilment, keyof PetState]> = [
      ['dying', 'health'],
      ['starving', 'nutrition'],
      ['exhausted', 'energy'],
      ['sad', 'happiness'],
    ];

    it.each(cases)('%s triggers at or below its threshold and not above', (ailment, stat) => {
      const threshold = AILMENT_THRESHOLDS[ailment];
      expect(assessCondition(healthyPet({ [stat]: threshold } as Partial<PetState>)).ailments).toContain(ailment);
      expect(assessCondition(healthyPet({ [stat]: threshold + 1 } as Partial<PetState>)).ailments).not.toContain(
        ailment,
      );
    });
  });

  it('orders ailments worst first and picks a single primary for the sprite', () => {
    const pet = healthyPet({ happiness: 10, nutrition: 10 });
    const condition = assessCondition(pet);
    expect(condition.ailments).toEqual(['starving', 'sad']);
    expect(condition.primary).toBe('starving');
  });

  it('lets `dying` win the sprite so a dying pet never renders as merely sad', () => {
    const pet = healthyPet({ health: 10, happiness: 5 });
    const condition = assessCondition(pet);
    expect(condition.primary).toBe('dying');
  });

  it('suppresses every overlay while dying', () => {
    const pet = healthyPet({ health: 1, nutrition: 0, energy: 0, happiness: 0 });
    const condition = assessCondition(pet);
    expect(condition.ailments).toEqual(AILMENT_PRECEDENCE.slice());
    expect(condition.primary).toBe('dying');
    expect(condition.overlays).toEqual([]);
  });

  it('caps overlays at two even when everything is wrong', () => {
    const pet = healthyPet({ nutrition: 0, energy: 0, happiness: 0 });
    const condition = assessCondition(pet);
    expect(condition.ailments).toEqual(['starving', 'exhausted', 'sad']);
    expect(condition.primary).toBe('starving');
    expect(condition.overlays).toEqual(['starving', 'exhausted']);
  });

  it('gives a lone ailment its own overlay, so one problem still shows particles', () => {
    const condition = assessCondition(healthyPet({ nutrition: 0 }));
    expect(condition.ailments).toEqual(['starving']);
    expect(condition.primary).toBe('starving');
    expect(condition.overlays).toEqual(['starving']);
  });

  it('scores severity from the worst vital', () => {
    expect(assessCondition(healthyPet({ })).severity).toBeCloseTo(0.1);
    expect(assessCondition(healthyPet({ energy: 25 })).severity).toBeCloseTo(0.75);
    expect(assessCondition(healthyPet({ health: 0, nutrition: 0, energy: 0, happiness: 0 })).severity).toBe(1);
  });

  it('has a first-person line for every ailment — it is the pet talking', () => {
    for (const ailment of AILMENT_PRECEDENCE) {
      const line = AILMENT_MESSAGE[ailment]('Miso');
      expect(line).toMatch(/\b(I|I'm|my|me)\b/i);
      expect(line).not.toContain('Miso');
    }
  });

  it('never leaves the mood field behind: ailments are derived, not stored', () => {
    const pet = healthyPet({ nutrition: 0 });
    const condition = assessCondition(pet);
    expect(condition).not.toHaveProperty('mood');
    expect(pet.mood).toBe('content');
  });
});

describe('assessDecline', () => {
  it('reads a healthy pet as well, with no visual decline', () => {
    const decline = assessDecline({ health: 90 });
    expect(decline.stage).toBe('well');
    expect(decline.intensity).toBe(0);
  });

  it('leaves a freshly adopted pet (health 78) untouched', () => {
    expect(assessDecline({ health: 78 }).stage).toBe('well');
    expect(assessDecline({ health: 78 }).intensity).toBe(0);
  });

  it('walks down the stages as health falls, without waiting for the dying cliff', () => {
    const stageAt = (health: number): PetDeclineStage => assessDecline({ health }).stage;
    expect(stageAt(DECLINE_BANDS.waning - 1)).toBe('waning');
    expect(stageAt(DECLINE_BANDS.unwell - 1)).toBe('unwell');
    expect(stageAt(DECLINE_BANDS.ailing - 1)).toBe('ailing');
    expect(stageAt(AILMENT_THRESHOLDS.dying)).toBe('critical');
  });

  it('ramps intensity up monotonically as health drops', () => {
    const readings = [80, 60, 40, 20, 1].map((health) => assessDecline({ health }).intensity);
    for (let index = 1; index < readings.length; index += 1) {
      expect(readings[index]).toBeGreaterThan(readings[index - 1]);
    }
    expect(readings[0]).toBe(0);
    expect(readings[readings.length - 1]).toBe(1);
  });

  it('keeps intensity inside 0..1 even for out-of-range health', () => {
    expect(assessDecline({ health: 200 }).intensity).toBe(0);
    expect(assessDecline({ health: -50 }).intensity).toBe(1);
  });
});

describe('AILMENT_MESSAGE asks only for what the app can accept', () => {
  it('sends an exhausted pet to move, since only moving lifts Vitality', () => {
    const line = "I'm running on empty. Take me for a walk or a workout?";
    expect(AILMENT_MESSAGE.exhausted('Blue', { canLogSleep: true })).toBe(line);
    expect(AILMENT_MESSAGE.exhausted('Blue', { canLogSleep: false })).toBe(line);
    expect(AILMENT_MESSAGE.exhausted('Blue')).toBe(line);
  });

  it('names an action the user can take for every other ailment too', () => {
    const actions = { dying: 'look after me', starving: 'Feed me', sad: 'Spend some time' };
    for (const [ailment, action] of Object.entries(actions)) {
      expect(AILMENT_MESSAGE[ailment as keyof typeof actions]('Blue')).toContain(action);
    }
  });
});

describe('applyForcedAilment', () => {
  const evolved = (): PetState => ({ ...createPet('u', 'Blue', 'dog', 'bear'), level: 14, endurance: 30, strength: 30 });

  it('lands on exactly the forced ailment', () => {
    for (const ailment of AILMENT_PRECEDENCE) {
      expect(assessCondition(applyForcedAilment(evolved(), ailment)).primary).toBe(ailment);
    }
  });

  it('keeps a previewed form whatever ailment is forced after it', () => {
    const runner = applyForcedForm(evolved(), 'runner');
    for (const ailment of ['exhausted', 'starving', 'sad', 'dying', 'healthy'] as const) {
      expect(getPetBuild(applyForcedAilment(runner, ailment))).toBe('runner');
    }
  });

  it('keeps a forced ailment when a form is previewed first', () => {
    // App applies the form, then the ailment: the form must not undo it.
    for (const form of ['runner', 'lifter'] as const) {
      const pet = applyForcedAilment(applyForcedForm(evolved(), form), 'sad');
      expect(assessCondition(pet).primary).toBe('sad');
      expect(getPetBuild(pet)).toBe(form);
    }
  });
});
