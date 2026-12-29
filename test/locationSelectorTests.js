'use strict';
const chai = require('chai');
const assert = chai.assert;
const locationSelector = require('../wtp/locationSelector');

// WPT sets Total = Queued + Testing, Queued = HighPriority + LowPriority,
// Blocking = Testing + queued tests at or above the priority of our API key
const loc = (location, pending) => {
    const p = Object.assign({HighPriority: 0, LowPriority: 0, Testing: 0, Idle: 0}, pending);
    p.Queued = p.HighPriority + p.LowPriority;
    p.Total = p.Queued + p.Testing;
    if (typeof p.Blocking === 'undefined') {
        p.Blocking = p.Testing + p.Queued;
    }
    return {location, PendingTests: p};
};

// runs the real update flow with a stubbed WPT response
const selectFrom = async (locations) => {
    const original = locationSelector.fetchLocations;
    locationSelector.fetchLocations = async () => locations.reduce((acc, l) => Object.assign(acc, {[l.location]: l}), {});
    try {
        await locationSelector.updateLocations();
    } finally {
        locationSelector.fetchLocations = original;
    }
    return locationSelector.location;
};

describe('WPT location selector', () => {
    describe('getLocationScore', () => {
        it('keeps the score of a location without a backlog unchanged', () => {
            const iad = loc('IAD_US_01', {Testing: 141, Idle: 7});
            assert.closeTo(locationSelector.getLocationScore(iad), 141 / 148, 1e-9);
        });
        it('scores an idle location with no backlog as 0', () => {
            assert.equal(locationSelector.getLocationScore(loc('IAD_US_01', {Idle: 5})), 0);
        });
        it('counts the low priority backlog as load', () => {
            const lax = loc('LAX_US_01', {LowPriority: 270, Idle: 2});
            assert.equal(locationSelector.getLocationScore(lax), 135);
        });
        it('counts a mixed priority backlog once', () => {
            const l = loc('IAD_US_01', {HighPriority: 4, LowPriority: 6, Testing: 10});
            assert.closeTo(locationSelector.getLocationScore(l), 2, 1e-9);
        });
        it('counts only the tests queued ahead of ours when WPT reports Blocking', () => {
            // 50 queued, 20 of them at or above our priority
            const l = loc('IAD_US_01', {LowPriority: 50, Testing: 5, Blocking: 25});
            assert.closeTo(locationSelector.getLocationScore(l), 5, 1e-9);
        });
        it('falls back to the whole queue when WPT does not report Blocking', () => {
            const l = loc('IAD_US_01', {HighPriority: 4, LowPriority: 6, Testing: 10});
            delete l.PendingTests.Blocking;
            assert.closeTo(locationSelector.getLocationScore(l), 2, 1e-9);
        });
        it('falls back to HighPriority when WPT reports neither Blocking nor Queued', () => {
            const l = loc('IAD_US_01', {HighPriority: 4, Testing: 10});
            delete l.PendingTests.Blocking;
            delete l.PendingTests.Queued;
            assert.closeTo(locationSelector.getLocationScore(l), 1.4, 1e-9);
        });
        it('scores a location without agents and without backlog as 1', () => {
            assert.equal(locationSelector.getLocationScore(loc('SLC_US_02', {})), 1);
        });
        it('scores a location without agents worse the longer its backlog is', () => {
            assert.equal(locationSelector.getLocationScore(loc('LAX_US_01', {LowPriority: 245})), 246);
        });
        it('returns a number when counters are missing or malformed', () => {
            assert.equal(locationSelector.getLocationScore({location: 'A_US_01'}), 1);
            assert.equal(locationSelector.getLocationScore({location: 'A_US_01', PendingTests: {}}), 1);
            assert.equal(locationSelector.getLocationScore({location: 'A_US_01', PendingTests: {Testing: 4}}), 1);
            assert.equal(locationSelector.getLocationScore({location: 'A_US_01', PendingTests: {Idle: 'x', Testing: '4', Queued: '4'}}), 2);
        });
    });
    describe('location selection', () => {
        // WPT numbers from 2026-12-29 01:00 UTC, when LAX_US_01 did not run any test for hours
        it('does not select a stalled location with idle agents and a long backlog', async () => {
            const best = await selectFrom([
                loc('IAD_US_01', {Testing: 141, Idle: 11}),
                loc('LAX_US_01', {LowPriority: 270, Idle: 2, Blocking: 232})
            ]);
            assert.equal(best, 'IAD_US_01');
        });
        it('does not select a location without agents and with a backlog', async () => {
            const best = await selectFrom([
                loc('IAD_US_01', {HighPriority: 3, Testing: 157}),
                loc('LAX_US_01', {LowPriority: 245})
            ]);
            assert.equal(best, 'IAD_US_01');
        });
        it('prefers a saturated location with a short queue over a location without agents', async () => {
            const locations = [
                loc('IAD_US_01', {LowPriority: 1, Testing: 149}),
                loc('SLC_US_02', {})
            ];
            assert.equal(await selectFrom(locations), 'IAD_US_01');
            assert.equal(await selectFrom(locations.slice().reverse()), 'IAD_US_01');
        });
        it('prefers a heavily backlogged location over a location without agents', async () => {
            const best = await selectFrom([
                loc('SLC_US_02', {}),
                loc('IAD_US_01', {LowPriority: 500, Testing: 10})
            ]);
            assert.equal(best, 'IAD_US_01');
        });
        it('selects the least loaded location', async () => {
            const best = await selectFrom([
                loc('IAD_US_01', {Testing: 140, Idle: 10}),
                loc('LAX_US_01', {Testing: 30, Idle: 10}),
                loc('SLC_US_02', {LowPriority: 4, Testing: 8})
            ]);
            assert.equal(best, 'LAX_US_01');
        });
        it('breaks a tie in favour of the bigger location', async () => {
            const locations = [
                loc('LAX_US_01', {Idle: 3}),
                loc('IAD_US_01', {Idle: 12})
            ];
            assert.equal(await selectFrom(locations), 'IAD_US_01');
            assert.equal(await selectFrom(locations.slice().reverse()), 'IAD_US_01');
        });
        it('selects the location without agents that has the shortest backlog when no location has agents', async () => {
            const best = await selectFrom([
                loc('LAX_US_01', {LowPriority: 20}),
                loc('SLC_US_02', {LowPriority: 2})
            ]);
            assert.equal(best, 'SLC_US_02');
        });
        it('ignores locations outside the allowed regions', async () => {
            const best = await selectFrom([
                loc('LHR_UK_01', {Idle: 50}),
                loc('IAD_US_01', {Testing: 140, Idle: 10})
            ]);
            assert.equal(best, 'IAD_US_01');
        });
    });
});
