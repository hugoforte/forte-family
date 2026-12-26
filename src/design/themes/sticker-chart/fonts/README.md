# Fonts of the Sticker Chart theme

Fraunces is under the SIL Open Font License, whose text stands beside it: [OFL-Fraunces.txt](OFL-Fraunces.txt). It does not reserve its name, so a cut version may keep it. The text font is one that themes share: [src/design/fonts](../../../fonts/README.md).

`fraunces.woff2` is the prototype's file (`prototype/themes/sticker-chart/fonts/`), cut to what the theme uses, which makes it 27 KB instead of 121 KB: weight 800, full softness, no wonky letters, optical size 14 to 48.

To cut it again, with [fontTools](https://github.com/fonttools/fonttools) (`pip install fonttools brotli`):

```sh
fonttools varLib.instancer fraunces.woff2 SOFT=100 WONK=0 wght=800 opsz=14:48 -o cut.ttf
fonttools ttLib.woff2 compress cut.ttf
```
