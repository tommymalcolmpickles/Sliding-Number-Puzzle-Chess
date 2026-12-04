import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './deps.js';
import { isDay, readConfig, validateSetting } from './config.js';

describe('readConfig', () => {
  it('gives the defaults when nothing is saved', () => {
    expect(readConfig(undefined)).toEqual(DEFAULT_CONFIG);
    expect(readConfig({})).toEqual(DEFAULT_CONFIG);
  });

  it('takes valid values, including numbers and booleans sent as strings', () => {
    expect(readConfig({
      challengeMessages: 'false',
      challengeMessagesPerDay: '3',
      rankedMinAccountAgeDays: 30,
      offerComputerAfterSeconds: 45,
      dailyStart: ' 2027-02-14 ',
    })).toEqual({
      challengeMessages: false,
      challengeMessagesPerDay: 3,
      rankedMinAccountAgeDays: 30,
      offerComputerAfterSeconds: 45,
      dailyStart: '2027-02-14',
    });
  });

  it('falls back on anything unusable', () => {
    expect(readConfig({
      challengeMessages: 'maybe',
      challengeMessagesPerDay: -1,
      rankedMinAccountAgeDays: 2.5,
      offerComputerAfterSeconds: 'soon',
      dailyStart: '2027-02-30',
    })).toEqual(DEFAULT_CONFIG);
  });
});

describe('settings validation', () => {
  it('knows a real day', () => {
    expect(isDay('2027-01-01')).toBe(true);
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2027-02-29')).toBe(false);
    expect(isDay('27-1-1')).toBe(false);
    expect(isDay(20270101)).toBe(false);
  });

  it('accepts empty (the default) and good values, explains bad ones', () => {
    expect(validateSetting('dailyStart', '')).toEqual({ success: true });
    expect(validateSetting('dailyStart', '2027-03-01')).toEqual({ success: true });
    expect(validateSetting('dailyStart', 'March 1st')).toMatchObject({ success: false, error: expect.stringContaining('2027-01-01') });
    expect(validateSetting('offerComputerAfterSeconds', 30)).toEqual({ success: true });
    expect(validateSetting('offerComputerAfterSeconds', 1)).toMatchObject({ success: false });
    expect(validateSetting('challengeMessagesPerDay', 'ten')).toMatchObject({ success: false });
  });
});
