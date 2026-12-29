'use strict';
const chai = require('chai');
const assert = chai.assert;
const locationSelector = require('../wtp/locationSelector');

const loc = (location, pending) => ({
    location,
    PendingTests: Object.assign({Total: 0, HighPriority: 0, LowPriority: 0, Queued: 0, Testing: 0, Blocking: 0, Idle: 0}, pending)
});

const pickBest = (locations) => {
    locations.forEach((l) => {
        l.score = locationSelector.getLocationScore(l);
    });
    return locationSelector.getBestLocationId(locations);
};

describe('WPT location selector', () => {
    describe('getLocationScore', () => {
        it('keeps the score of a location without a backlog unchanged', () => {
            const iad = loc('IAD_US_01', {Total: 141, Testing: 141, Blocking: 141, Idle: 7});
            assert.closeTo(locationSelector.getLocationScore(iad), 141 / 148, 1e-9);
        });
        it('scores an idle location with no backlog as 0', () => {
            assert.equal(locationSelector.getLocationScore(loc('IAD_US_01', {Idle: 5})), 0);
        });
        it('counts the low priority backlog as load', () => {
            const lax = loc('LAX_US_01', {Total: 270, LowPriority: 270, Queued: 270, Blocking: 232, Idle: 2});
            assert.equal(locationSelector.getLocationScore(lax), 135);
        });
        it('does not count high priority tests twice', () => {
            const l = loc('IAD_US_01', {Total: 14, HighPriority: 4, Queued: 4, Testing: 10, Idle: 0});
            assert.closeTo(locationSelector.getLocationScore(l), 1.4, 1e-9);
        });
        it('scores a location without agents and without backlog as 1', () => {
            assert.equal(locationSelector.getLocationScore(loc('SLC_US_02', {})), 1);
        });
        it('scores a location without agents worse the longer its backlog is', () => {
            const l = loc('LAX_US_01', {Total: 245, LowPriority: 245, Queued: 245});
            assert.equal(locationSelector.getLocationScore(l), 246);
        });
    });
    describe('getBestLocationId', () => {
        // WPT numbers from 2026-12-29 01:00 UTC, when LAX_US_01 did not run any test for hours
        it('does not select a stalled location with idle agents and a long backlog', () => {
            const best = pickBest([
                loc('IAD_US_01', {Total: 141, Testing: 141, Blocking: 141, Idle: 11}),
                loc('LAX_US_01', {Total: 270, LowPriority: 270, Queued: 270, Blocking: 232, Idle: 2})
            ]);
            assert.equal(best, 'IAD_US_01');
        });
        it('does not select a location without agents and with a backlog', () => {
            const best = pickBest([
                loc('IAD_US_01', {Total: 160, HighPriority: 3, Queued: 3, Testing: 157, Idle: 0}),
                loc('LAX_US_01', {Total: 245, LowPriority: 245, Queued: 245})
            ]);
            assert.equal(best, 'IAD_US_01');
        });
    });
});
