# The hops-dashi identity

Dashi is the Japanese stock made from kombu, a kelp, and bonito flakes: two ingredients, one clear broth, as hops-dashi makes one list from Umami and Twenty.
The mark is a d built from what the calendar already draws: a dot for a visit, a ring for a contact, a line for time.

## Files

| File | For |
|---|---|
| `mark.svg` | The mark in two colours that hold on dark and on light. Transparent, on a 32 by 32 grid |
| `mark-mono.svg` | One colour. Placed inline it takes the text colour; as an `<img>` it is black |
| `icon.svg` | The browser tab and app icon, on its own dark tile |
| `wordmark.svg` | The name on dark ground |
| `wordmark-light.svg` | The name on light ground |
| `tokens.css` | The interface colours, light and dark, with their measured contrast |
| `header.svg` | Top of the README, 1280 by 320 |
| `social.png` | GitHub's social preview, 1280 by 640 |
| `empty-today.svg` | Nobody left to reach. Moves once for about four seconds, then rests; still under reduced motion |
| `sketches/` | The two other directions, and pictures of all three and of the finished set |

Place `empty-today.svg` inline to give it the colours of the page. As an `<img>` it uses the colours of `mark.svg`.
The calendars in `header.svg` and `social.png` are made up.

## Colours

| | Dark | Light | From |
|---|---|---|---|
| Accent | `#e0ac45` | `#815b08` | clear dashi |
| Series 1 | `#5bb5a2` | `#2a7868` | kombu |
| Series 2 | `#d98a94` | `#a8505f` | bonito flakes |
| Ground | `#0e1614` | `#fbfcfa` | kombu, very dark and very pale |

`mark.svg` uses `#b9821b` and `#3d8a78`, between the two modes.
In the calendar the ring takes the accent, and the dots and the line take series 1, as in the mark.

## Space and size

- Clear space: a quarter of the mark's height on every side, two strokes of its ring. It is measured from the drawing, not from the edge of the file.
- Smallest size: `mark.svg` and `icon.svg` 16 px high, the wordmark 96 px wide.
- The mark sits sharpest at 16, 32, 48 and 64 px.

## What not to do

- Do not break the stem or take out the dot: the mark then reads as "ai" or as a plain letter.
- Do not set the mark in front of the wordmark: the d in the name is the mark.
- Do not recolour, tilt, outline or shade it, or put it on a photo.
- Do not add bowls, chopsticks, brush lettering or Japanese characters.
- Do not join it with the logos of Umami, Twenty or Hopsworks. Write their names as plain text.
- Do not use series 2 for errors. `--danger` is for those.

## Lettering

Outfit, by The Outfit Project Authors, under the SIL Open Font License 1.1 (https://github.com/Outfitio/Outfit-Fonts). It is used as paths, so no font file is needed. The d is our own drawing. The interface keeps its own font.
