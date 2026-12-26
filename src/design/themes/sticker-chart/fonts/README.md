# Fonts of the Sticker Chart theme

Both fonts are under the SIL Open Font License, whose text stands beside each: [OFL-Fraunces.txt](OFL-Fraunces.txt), [OFL-AtkinsonHyperlegibleNext.txt](OFL-AtkinsonHyperlegibleNext.txt). Neither reserves its name, so a cut version may keep it.

They are the prototype's files (`prototype/themes/sticker-chart/fonts/`), cut to what the theme uses, which makes them 55 KB instead of 155 KB:

| File | Kept |
| --- | --- |
| `fraunces.woff2` | weight 800, full softness, no wonky letters, optical size 14 to 48 |
| `atkinson-hyperlegible-next.woff2` | weight 400 to 800 |

To cut them again, with [fontTools](https://github.com/fonttools/fonttools) (`pip install fonttools brotli`):

```sh
fonttools varLib.instancer fraunces.woff2 SOFT=100 WONK=0 wght=800 opsz=14:48 -o cut.ttf
fonttools varLib.instancer atkinson-hyperlegible-next.woff2 wght=400:800 -o cut.ttf
fonttools ttLib.woff2 compress cut.ttf
```
