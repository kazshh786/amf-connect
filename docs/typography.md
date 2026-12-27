# Accessible typography

AMF uses Material 3's display, headline, title, body and label roles. The web
retains its DM Sans body face and Manrope heading face; the native app uses its
platform font. A shared hierarchy within each client replaces isolated small
text sizes. Material typography allows a product's own typefaces and selected
roles; adopting it does not require replacing the AMF visual identity.

## Reading hierarchy

The sizes below are the unscaled baseline, expressed in CSS pixels on the web
and scalable native font units. Web values are implemented with relative units.

| Use                                 | Material role           | Size / line height                   |
| ----------------------------------- | ----------------------- | ------------------------------------ |
| Main prose and input values         | Body large              | 16 / 24                              |
| Supporting copy and helpers         | Body medium             | 14 / 20                              |
| Minor metadata                      | Body small              | 12 / 16                              |
| Buttons and other text controls     | Label large             | 14 / 20                              |
| Compact captions and badges         | Label medium            | 12 / 16                              |
| Section headings                    | Title large             | 22 / 28                              |
| Card titles                         | Title medium            | 16 / 24                              |
| Page headings                       | Headline medium / large | 28 / 36 or 32 / 40                   |
| Short prominent headings or numbers | Display roles           | 36 / 44 and larger where appropriate |

The 12-pixel metadata floor is an AMF design choice. Material 3 also defines an
11-pixel label-small role; AMF does not need to use every role in the scale. No
single font size establishes accessibility. Readability also depends on the
typeface, contrast, spacing, layout and the user's ability to enlarge text.

Use body styles for instructions and longer text. Do not reduce instructions,
form labels or action text to fit a dense card. Allow the card or control to grow
and wrap. Reserve compact metadata for short supporting values, and provide
the full content when a summary is shortened.

## Resizing and spacing

The web root respects the browser's default font size. Type roles use relative
units so that text can enlarge, and the viewport does not disable browser zoom.
Text-bearing controls use content-aware sizing and wrapping. Native Text and
TextInput honour system font scaling, without a product-wide scaling cap or
automatic shrinking to force text into a fixed box.

When changing layouts, check that essential text and controls remain usable at
200% text size. Test the user's text-spacing overrides separately: line height
1.5 times the font size, paragraph spacing 2 times, letter spacing 0.12 times and
word spacing 0.16 times. These are override checks, not the default typography
settings. Avoid clipped headings, hidden instructions and fixed-height buttons
that cannot accommodate an extra line.

## Text colour

Use the appropriate text colour for its surface. Muted text and placeholders
still need sufficient contrast; visual de-emphasis must not make instructions
difficult to read. Gold accents used as text on a pale surface require a darker
text tone than decorative gold on dark green.

Normal text targets at least 4.5:1 contrast against its actual background. Large
text has a 3:1 WCAG minimum, although the ordinary text palette can exceed this.
Check transparent foregrounds against the composited background and account for
different selected, warning and dark-surface states. Disabled controls and
decorative marks are not substitutes for testing enabled text.

## Verification scope

The focused browser scenarios exercise representative portal content, labels,
contrast, text enlargement and spacing overrides. Existing browser workflows
continue to exercise the wider application. CI screenshots provide desktop,
phone and enlarged-text review evidence. The exact passing run and private
deployment receipt belong in the release pull request.

Native TypeScript and platform exports verify the source and bundling. Actual
iOS/Android devices, screen readers and the full range of system text settings
require separate interaction testing. This typography work is not a claim of a
complete WCAG conformance audit.

## Primary guidance

- [Material 3: applying type](https://m3.material.io/styles/typography/applying-type)
- [Google's Material 3 typography scale](https://developer.android.com/develop/ui/compose/designsystems/material3#typography)
- [WCAG 2.2: contrast minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
- [WCAG 2.2: resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html)
- [WCAG 2.2: text spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html)
