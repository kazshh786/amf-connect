# Tarbiyah curriculum catalogue

This package provides curriculum metadata and links for AMF lesson planning. It contains the user's supplied lesson titles and eight module descriptions. It does not contain Tarbiyah lesson bodies or teaching-resource files.

## Public API

Import from `packages/curriculum/index.ts`. Exports are `MODULES`, `LESSONS`, `BAND_COURSES`, `BAND_URLS`, `CURRICULUM_BANDS`, `CATALOGUE_GAPS`, `CATALOGUE_PROVENANCE`, `bandForGroup`, `lessonsForGroup`, and `lessonById`.

`LESSONS` contains 460 rows with unique stable IDs, covering 457 distinct lesson codes. The boys/girls variants of 6D-07, 6E-06 and 6F-07 remain separate entries. Each row retains its original source line and exact supplied title. A1 and A2 use band A's catalogue; each class must keep its own plans and progress. Band F is retained because the supplied material includes it. This package creates no AMF classes.

| Band | Module 1 |   2 |   3 |   4 |   5 |   6 |   7 |   8 | Total |
| ---- | -------: | --: | --: | --: | --: | --: | --: | --: | ----: |
| A    |        8 |   8 |   8 |   8 |   4 |   8 |   8 |   4 |    56 |
| B    |        8 |   8 |   8 |   8 |   6 |   8 |   8 |   4 |    58 |
| C    |       11 |  11 |  12 |  11 |  11 |   9 |   0 |   9 |    74 |
| D    |       12 |  11 |  11 |  12 |  11 |  12 |  12 |   9 |    90 |
| E    |       12 |  11 |  12 |  12 |  11 |  13 |  11 |  11 |    93 |
| F    |       10 |  11 |  12 |  10 |  11 |  12 |  12 |  11 |    89 |

The supplied list omits all Band C Module 7 entries, 6C-06 and 5E-05. These omissions are explicitly recorded in `CATALOGUE_GAPS`. Public listings were not used to reconstruct missing supplied lessons. The trailing text “Upload teacher community resources” in the attachment was excluded as an interface label.

## Link verification

Public metadata was checked on **27 December 2026**. Tarbiyah's [robots.txt](https://tarbiyah.education/robots.txt) advertises its [public sitemap](https://tarbiyah.education/wp-sitemap.xml). The following child sitemaps supplied actual URLs:

- [Courses](https://tarbiyah.education/wp-sitemap-posts-sfwd-courses-1.xml): 48 URLs.
- [Lessons](https://tarbiyah.education/wp-sitemap-posts-sfwd-lessons-1.xml): 543 URLs.
- [Teaching resources](https://tarbiyah.education/wp-sitemap-posts-downloads-1.xml): 474 URLs.
- [Bands](https://tarbiyah.education/wp-sitemap-posts-bands-1.xml): 6 URLs.
- [Module overviews](https://tarbiyah.education/wp-sitemap-posts-modules-1.xml): 8 URLs.

The public [downloads archive](https://tarbiyah.education/downloads/) and its 118 subsequent pages supplied 474 resource titles and hrefs. Only public archive metadata was read. No authentication, licence check, course body or protected file download was attempted. The user-provided example course and resource routes redirected to Tarbiyah's login screen.

`linkStatus` distinguishes `verified-listed`, `user-provided`, and `unavailable`. All URLs shipped by this version are `verified-listed`: the URL was observed in official public metadata. This status **does not mean authenticated content or access rights were tested**. Any future direct user-supplied URL that has not been observed publicly should use `user-provided`, not `verified-listed`.

There are **48 course links, 440 direct lesson links and 458 resource links**. Missing direct URLs are absent, not generated. The UI should offer the band's module URL as fallback, and allow an authorised teacher or administrator to attach a confirmed link to the plan.

### Ambiguous lesson routes

Nineteen supplied lesson codes have multiple plausible publicly listed routes. Their direct lesson links remain unavailable: 6C-01/02/03/04/05/07/09, 8C-01/02/04/05/06/07/08/09, 4D-02/07, 5E-06 and 6E-04. The supplied title for 3A-02 appears in a public URL with the conflicting code 3A-01, so its direct link is also unavailable. All 20 have course fallback links and candidate evidence in `link-evidence.json`.

Five unique same-code routes use shortened or changed title slugs: 2B-02, 1C-04, 2C-02, 7D-02 and 4E-02. Their mappings verify the listed code and URL only. Supplied titles remain unchanged. No current lesson content was fetched to resolve wording differences.

### Resource URL exceptions

Archive headings were used to establish resource identity because some actual URLs contain the wrong lesson number or omit a band. Examples include:

| Supplied lesson | Publicly listed resource path | Evidence                                                                                        |
| --------------- | ----------------------------- | ----------------------------------------------------------------------------------------------- |
| 5D-09           | `band-d-module-5-lesson-12/`  | [Archive page 59](https://tarbiyah.education/downloads/page/59/)                                |
| 5D-10           | `band-d-module-5-lesson-9/`   | [Archive page 60](https://tarbiyah.education/downloads/page/60/)                                |
| 6D-07 girls     | `band-d-module-6-lesson-12/`  | [Archive page 56](https://tarbiyah.education/downloads/page/56/), paired `(G)` and `(B)` labels |
| 6E-06 girls     | `band-e-module-6-lesson-7/`   | [Archive page 103](https://tarbiyah.education/downloads/page/103/), explicit GIRLS label        |
| 6E-07           | `band-e-module-6-lesson-7-2/` | [Archive page 102](https://tarbiyah.education/downloads/page/102/)                              |
| 2C-04           | `band-module-2-lesson-4/`     | [Archive page 47](https://tarbiyah.education/downloads/page/47/)                                |
| 3C-01           | `band-c-module-3lesson-1/`    | [Archive page 45](https://tarbiyah.education/downloads/page/45/)                                |

The D6-07 pair uses `(B)`/`(G)` in official headings, mapped to the user's boys/girls variants. The two F6-07 resource listings are only labelled “7” and “7 B”; their variant identity is insufficiently clear, so both direct resource links remain unavailable.

## Evidence and maintenance

`link-evidence.json` preserves the actual public URL inventories, source URLs and sitemap hashes, per-lesson link mappings, public resource headings, and unresolved candidates. `CATALOGUE_PROVENANCE` records the uploaded source's byte hash, a parsed-row hash, counts and verification date. No raw authenticated page content or credential is stored.

When revising the catalogue, retain stable IDs and independent class progress. Do not choose among duplicate routes merely by removing suffixes or generating slugs. Recheck public listings or use a teacher-confirmed direct URL. Keep the original gaps explicit until the user supplies the omitted lessons.

Run scoped verification with:

```sh
node --import tsx --test packages/curriculum/catalogue.test.ts
```
