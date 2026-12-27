import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  BAND_COURSES,
  BAND_URLS,
  CATALOGUE_GAPS,
  CATALOGUE_PROVENANCE,
  CURRICULUM_BANDS,
  LESSONS,
  MODULES,
  bandForGroup,
  lessonById,
  lessonsForGroup,
} from './index.js';

const evidence = JSON.parse(
  readFileSync(new URL('./link-evidence.json', import.meta.url), 'utf8'),
) as {
  sitemaps: { source: string; urls: string[] }[];
  lessonMappings: { id: string; url: string; source: string }[];
  resourceMappings: { id: string; url: string; source: string; heading: string }[];
  unresolvedLessons: { id: string; candidates: string[] }[];
  unresolvedResources: { id: string }[];
};

function listed(fragment: string): Set<string> {
  return new Set(evidence.sitemaps.find((source) => source.source.includes(fragment))?.urls);
}

test('all supplied rows and exact titles survive the import', () => {
  assert.equal(LESSONS.length, 460);
  assert.equal(new Set(LESSONS.map((lesson) => lesson.id)).size, 460);
  assert.equal(new Set(LESSONS.map((lesson) => lesson.code)).size, 457);
  assert.deepEqual(
    Object.fromEntries(
      CURRICULUM_BANDS.map((band) => [
        band,
        LESSONS.filter((lesson) => lesson.band === band).length,
      ]),
    ),
    { A: 56, B: 58, C: 74, D: 90, E: 93, F: 89 },
  );

  const suppliedRows = LESSONS.map((lesson) => ({
    id: lesson.id,
    code: lesson.code,
    band: lesson.band,
    moduleNumber: lesson.moduleNumber,
    lessonNumber: lesson.lessonNumber,
    title: lesson.title,
    ...(lesson.variant ? { variant: lesson.variant } : {}),
    sourceLine: lesson.sourceLine,
  }));
  assert.equal(
    createHash('sha256').update(JSON.stringify(suppliedRows)).digest('hex'),
    CATALOGUE_PROVENANCE.sourceRowsSha256,
  );
});

test('duplicate codes retain separate boys and girls variants', () => {
  for (const code of ['6D-07', '6E-06', '6F-07']) {
    const variants = LESSONS.filter((lesson) => lesson.code === code);
    assert.equal(variants.length, 2);
    assert.deepEqual(variants.map((lesson) => lesson.variant).sort(), ['boys', 'girls']);
    assert.notEqual(variants[0].id, variants[1].id);
  }
});

test('groups share the correct band catalogue without introducing class data', () => {
  assert.equal(bandForGroup('islamic-studies/A1'), 'A');
  assert.equal(bandForGroup('islamic-studies/E2'), 'E');
  assert.equal(bandForGroup('arabic/1'), undefined);
  assert.equal(bandForGroup('islamic-studies/A10'), undefined);
  assert.equal(bandForGroup('islamic-studies/A1/extra'), undefined);
  assert.deepEqual(lessonsForGroup('islamic-studies/A1'), lessonsForGroup('islamic-studies/A2'));
  assert.equal(lessonsForGroup('islamic-studies/C2').length, 74);
  assert.deepEqual(lessonsForGroup('urdu/1'), []);
  assert.equal(lessonById('tarbiyah-1e-01')?.band, 'E');
  assert.equal(lessonById('not-a-lesson'), undefined);
});

test('missing supplied content remains explicit and is never filled from external listings', () => {
  assert.equal(CATALOGUE_GAPS.length, 3);
  assert.equal(
    LESSONS.some((lesson) => lesson.band === 'C' && lesson.moduleNumber === 7),
    false,
  );
  assert.equal(
    LESSONS.some((lesson) => lesson.code === '6C-06'),
    false,
  );
  assert.equal(
    LESSONS.some((lesson) => lesson.code === '5E-05'),
    false,
  );
  assert.ok(BAND_COURSES.C[7]);
});

test('all band and module URLs are observed official URLs, including nonstandard course slugs', () => {
  assert.equal(MODULES.length, 8);
  for (const module of MODULES) assert.ok(listed('posts-modules').has(module.overviewUrl));
  for (const band of CURRICULUM_BANDS) {
    assert.ok(listed('posts-bands').has(BAND_URLS[band]));
    assert.equal(Object.keys(BAND_COURSES[band]).length, 8);
    for (const url of Object.values(BAND_COURSES[band])) assert.ok(listed('sfwd-courses').has(url));
  }
  assert.ok(BAND_COURSES.C[6].endsWith('-2/'));
  assert.ok(BAND_COURSES.C[7].endsWith('-2/'));
});

test('every exposed direct link has recorded public evidence and honest status', () => {
  const lessonMappings = new Map(evidence.lessonMappings.map((mapping) => [mapping.id, mapping]));
  const resourceMappings = new Map(
    evidence.resourceMappings.map((mapping) => [mapping.id, mapping]),
  );
  for (const lesson of LESSONS) {
    assert.equal(lesson.moduleUrl, BAND_COURSES[lesson.band][lesson.moduleNumber]);
    assert.equal(lesson.linkStatus.module, 'verified-listed');
    if (lesson.lessonUrl) {
      assert.ok(listed('sfwd-lessons').has(lesson.lessonUrl));
      assert.equal(lessonMappings.get(lesson.id)?.url, lesson.lessonUrl);
      assert.equal(lesson.linkStatus.lesson, 'verified-listed');
    } else assert.equal(lesson.linkStatus.lesson, 'unavailable');
    if (lesson.resourceUrl) {
      assert.ok(listed('posts-downloads').has(lesson.resourceUrl));
      assert.equal(resourceMappings.get(lesson.id)?.url, lesson.resourceUrl);
      assert.equal(lesson.linkStatus.resource, 'verified-listed');
    } else assert.equal(lesson.linkStatus.resource, 'unavailable');
  }
  assert.equal(LESSONS.filter((lesson) => lesson.lessonUrl).length, 440);
  assert.equal(LESSONS.filter((lesson) => lesson.resourceUrl).length, 458);
});

test('ambiguous lesson routes and unlabelled resource variants stay unresolved', () => {
  assert.equal(evidence.unresolvedLessons.length, 20);
  for (const unresolved of evidence.unresolvedLessons) {
    assert.equal(lessonById(unresolved.id)?.lessonUrl, undefined);
    assert.ok(lessonById(unresolved.id)?.moduleUrl);
  }
  assert.ok(
    evidence.unresolvedLessons
      .find((lesson) => lesson.id === 'tarbiyah-3a-02')
      ?.candidates.some((url) => url.includes('module-3a-01-uswatun-hasanah')),
  );
  assert.deepEqual(
    evidence.unresolvedResources.map((lesson) => lesson.id),
    ['tarbiyah-6f-07-boys', 'tarbiyah-6f-07-girls'],
  );
  for (const unresolved of evidence.unresolvedResources)
    assert.equal(lessonById(unresolved.id)?.resourceUrl, undefined);
});

test('resource mapping follows public headings when their URL numbers are incorrect', () => {
  const expectations: Record<string, string> = {
    'tarbiyah-5d-09': 'band-d-module-5-lesson-12/',
    'tarbiyah-5d-10': 'band-d-module-5-lesson-9/',
    'tarbiyah-6d-07-girls': 'band-d-module-6-lesson-12/',
    'tarbiyah-6e-06-girls': 'band-e-module-6-lesson-7/',
    'tarbiyah-6e-07': 'band-e-module-6-lesson-7-2/',
    'tarbiyah-2c-04': 'band-module-2-lesson-4/',
    'tarbiyah-3c-01': 'band-c-module-3lesson-1/',
  };
  for (const [id, suffix] of Object.entries(expectations))
    assert.equal(lessonById(id)?.resourceUrl, `https://tarbiyah.education/downloads/${suffix}`);
});
