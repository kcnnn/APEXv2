import test from 'node:test';
import assert from 'node:assert/strict';
import { needsTrimCheck, verifiedTrim, waterPhotoIntent, waterFollowups } from '../inspection-water-evidence.js';

const reading = { tool: 'tape', trim: 'casing', aligned: true, visibleMark: '2' };

test('direct, prompted and narrated detail shots can trigger a trim check', () => {
    assert.ok(needsTrimCheck({}, '', 'Door casing', []));
    assert.ok(needsTrimCheck({}, '', 'Baseboard', []));
    assert.ok(needsTrimCheck({}, '', 'Wall', []));
    assert.ok(needsTrimCheck({}, '', '', ['casing-present']));
    assert.ok(needsTrimCheck({}, '', 'Vanity', ['tape-present']));
    assert.ok(needsTrimCheck({ fieldCaptureTask: 'water-casing' }, '', '', []));
    assert.ok(needsTrimCheck({}, 'Here is the trim around the door.', 'Floor', []));
    assert.ok(needsTrimCheck({ guidedLabel: 'Bathroom · Door casing' }, '', '', []));
    assert.equal(needsTrimCheck({}, '', 'Overview', ['casing-present'], true), false);
    assert.equal(needsTrimCheck({}, '', 'Sink', ['baseboard-present']), false);
    assert.equal(needsTrimCheck({ qualityWarning: 'Blurry' }, '', 'Door casing', ['casing']), false);
});

test('only an aligned tape with a readable mark and identified trim counts', () => {
    for (const visibleMark of ['3', '2 1/4"', '2½', '2 in', '3.5', '1/8', '50 mm']) {
        assert.equal(verifiedTrim({ ...reading, visibleMark }), 'casing', visibleMark);
    }
    for (const visibleMark of ['', null, 'not legible', '2 or 3', '3/0', 'about 2', 'inches']) {
        assert.equal(verifiedTrim({ ...reading, visibleMark }), '');
    }
    for (const invalid of [{ tool: 'none' }, { trim: 'unknown' }, { aligned: false }]) {
        assert.equal(verifiedTrim({ ...reading, ...invalid }), '');
    }
    assert.equal(verifiedTrim({ ...reading, trim: 'baseboard' }), 'baseboard');
});

test('the actual measured trim wins over a conflicting prompt or first-pass caption', () => {
    assert.deepEqual(waterPhotoIntent({
        task: 'water-baseboard', subject: 'Wall', context: 'Baseboard', verified: new Set(['casing'])
    }), { subject: 'Door casing measurement', area: '' });
});

test('a caption, narration or an unverified tag cannot satisfy a casing measurement', () => {
    const room = { id: 'water-bathroom', waterRoom: true };
    const photo = { revision: 'shot', guidedLabel: 'Bathroom · Door casing measurement' };
    const check = { subjectId: room.id, waterEvidence: ['casing'], waterVerifiedTrim: ['casing'] };
    const pending = (overrides, shot = photo) => waterFollowups(room, [shot], 'Here is the door casing.', '',
        { notes: { 'fieldPhotoReview:shot': { ...check, ...overrides } }, observations: {} })
        .some(task => task.key === 'casing');
    assert.equal(pending({}), false);
    for (const extra of [{ waterVerifiedTrim: [] }, { waterEvidence: [] }, { subjectId: 'water-kitchen' },
        { issue: 'Photo appears blurry' }, { issue: 'Photo may show a different subject' }, { failed: true }]) {
        assert.equal(pending(extra), true);
    }
    assert.equal(pending({}, { ...photo, qualityWarning: 'Blurry' }), true);
});
