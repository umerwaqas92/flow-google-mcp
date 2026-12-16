import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FlowFormatError,
  parseCredits,
  parseMediaLookup,
  parseProjectContents,
  parseProjectsPage,
} from '../src/flow-parsers.js';

const PID = '55edd618-9976-4051-b746-a14f9f3b9caa';
const MID = '112336eb-f54a-48ab-b0bd-e177989d02a6';
const WF = '43c354d5-2735-4234-a383-fa844e274074';
const VID = '01b39a15-04c8-4bdd-afd7-ceaad2ed1022';
const VWF = '00b39a27-c4e7-4d97-b843-7f9e6bafb7ef';

test('parseCredits reads the total balance and handles zero', () => {
  assert.deepEqual(parseCredits([1020, 1, 2, 2, null, 1020, [1799874435, 970000000]]), { credits: 1020 });
  assert.deepEqual(parseCredits([0, 1, 2, 2, null, 0, [1, 2]]), { credits: 0 });
  assert.deepEqual(parseCredits([null, null, 2, 2, null, null, [1, 2]]), { credits: 0 });
  assert.throws(() => parseCredits(null), FlowFormatError);
  assert.throws(() => parseCredits(['many']), FlowFormatError);
});

test('parseProjectsPage extracts ids, titles, thumbnails and next token', () => {
  const frame = [
    [
      [PID, ['Flow MCP Test Project', null, [1797426495, 958522000], 'https://lh3.googleusercontent.com/thumb', MID, ['https://lh3.googleusercontent.com/thumb2']]],
      ['4fabacf1-459e-4dc2-bcf5-caa97bc29605', ['Dec 15, 06:56 pm', null, [1797342984, 617820000]]],
      ['bad-row'],
      [123, ['ignored']],
    ],
    'NEXT_TOKEN',
    null,
  ];
  const page = parseProjectsPage(frame, { limit: 10 });
  assert.equal(page.nextPageToken, 'NEXT_TOKEN');
  assert.equal(page.projects.length, 2);
  assert.equal(page.projects[0].id, PID);
  assert.equal(page.projects[0].title, 'Flow MCP Test Project');
  assert.equal(page.projects[0].thumbnail, 'https://lh3.googleusercontent.com/thumb');
  assert.equal(page.projects[0].lastMediaId, MID);
  assert.match(page.projects[0].updatedAt, /^2026-12-16T/);
  assert.equal(page.projects[1].title, 'Dec 15, 06:56 pm');
  assert.equal(page.projects[1].thumbnail, null);
});

test('parseProjectContents returns items with their primary media and standalone uploads', () => {
  const imageMedia = [
    MID, PID, WF, null, null,
    [[1797426592, 116873000], 'A serene mountain lake at golden hour', null, null, null, 'https://lh3.googleusercontent.com/preview', [null, null, null, null, 1], null, null, null, 'https://lh3.googleusercontent.com/full', null, null, 911398],
    null, null,
  ];
  const uploadMedia = [
    '807b8cfb-02c6-426b-9653-0677fd3d5338', PID, 'd7dc2306-f1ec-4042-9705-b845cc082907', null, null,
    [[1797426227, 302085000], null, null, null, null, 'https://lh3.googleusercontent.com/upload-preview', [null, null, null, null, 1], null, null, null, 'https://lh3.googleusercontent.com/upload', null, null, 132777],
    null, null,
  ];
  const frame = [
    null,
    [[WF, null, null, ['Serene mountain lake at sunset', [1797426592, 116873000], null, null, MID, 'secondary', [1797426594, 608599000]], PID]],
    [imageMedia, uploadMedia],
    [],
  ];
  const parsed = parseProjectContents(frame);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].id, WF);
  assert.equal(parsed.items[0].mediaId, MID);
  assert.equal(parsed.items[0].caption, 'Serene mountain lake at sunset');
  assert.equal(parsed.items[0].media.url, 'https://lh3.googleusercontent.com/full');
  assert.equal(parsed.items[0].media.sizeBytes, 911398);
  assert.equal(parsed.items[0].media.prompt, 'A serene mountain lake at golden hour');
  assert.equal(parsed.media.length, 2);
  assert.ok(parsed.mediaById.has('807b8cfb-02c6-426b-9653-0677fd3d5338'));
});

test('parseProjectContents detects video records', () => {
  const videoMedia = [
    VID, '4fabacf1-459e-4dc2-bcf5-caa97bc29605', VWF, null, null,
    [[1797344152, 776142000], 'prompt', null, null, null, 'https://lh3.googleusercontent.com/poster', [null, [['macaron_cookie_t2v_15s_360p', 1, null, null, 1, 4]], [['prompt']], null, 3], null, [3], 1, 'https://lh3.googleusercontent.com/poster2', null, null, 2675736],
    null,
    [[null, 946105, null, null, null, null, null, 'prompt', 'https://lh3.googleusercontent.com/poster', null, null, null, 'macaron_cookie_t2v_15s_360p', '', null, false, 1], [null, null, [15]], [VWF], null, null, ['https://lh3.googleusercontent.com/poster']],
  ];
  const frame = [
    null,
    [[VWF, null, null, ['CCTV ad', [1797344152, 776142000], null, null, VID, null, null], '4fabacf1-459e-4dc2-bcf5-caa97bc29605']],
    [videoMedia],
    [],
  ];
  const parsed = parseProjectContents(frame);
  const rec = parsed.media[0];
  assert.equal(rec.kind, 'video');
  assert.equal(rec.model, 'macaron_cookie_t2v_15s_360p');
  assert.equal(rec.sizeBytes, 2675736);
  assert.equal(parsed.items[0].media.kind, 'video');
});

test('parseMediaLookup prefers signed flow-content URLs', () => {
  const videoFrame = [
    VID, PID, VWF, null, null,
    [[1, 2], 'prompt', null, null, null, 'https://storage.googleapis.com/ai-sandbox-videofx/image/poster', [null, null, null, null, 1], null, null, null, 'https://storage.googleapis.com/ai-sandbox-videofx/image/poster', null, null, 2675736],
    null,
    [['info'], [null, null, [15]], [VWF], null, null, ['https://lh3.googleusercontent.com/page']],
  ];
  // Add the exact /video/ URL shape Flow returns in slot 8 of m7[0].
  videoFrame[7][0][8] = 'https://flow-content.google/video/01b39a15-04c8-4bdd-afd7-ceaad2ed1022?Expires=1&Signature=sig';
  videoFrame[7][5][0] = videoFrame[7][0][8];
  const video = parseMediaLookup(videoFrame, VID, { kind: 'video' });
  assert.equal(video.downloadUrl, videoFrame[7][0][8]);
  assert.equal(video.kind, 'video');
  assert.equal(video.sizeBytes, 2675736);

  const imageUrl = 'https://flow-content.google/image/4cbb546d-4611-42a6-9655-66f4116477bf?Expires=1&Signature=sig';
  const imageFrame = [
    MID, PID, WF, null, null,
    [[1, 2], 'prompt', null, null, null, 'https://lh3.googleusercontent.com/asb/x', null, null, null, null, imageUrl, null, null, 2344939],
    [[imageUrl, null, null, 1]],
    null,
  ];
  const image = parseMediaLookup(imageFrame, MID, { kind: 'image' });
  assert.equal(image.downloadUrl, imageUrl);
  assert.equal(image.kind, 'image');
  assert.equal(image.sizeBytes, 2344939);

  const auto = parseMediaLookup(videoFrame, VID);
  assert.equal(auto.kind, 'video');
  assert.equal(auto.downloadUrl, videoFrame[7][0][8]);
  assert.throws(() => parseMediaLookup([null, null, null], MID), FlowFormatError);
  assert.throws(() => parseMediaLookup([MID, PID, WF, null, null, [[1], 'p']], MID, { kind: 'video' }), FlowFormatError);
});
