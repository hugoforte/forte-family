# Fonts of the Family Binder theme

Fraunces is under the SIL Open Font License, whose text stands beside it: [OFL-Fraunces.txt](OFL-Fraunces.txt). It does not reserve its name, so a cut version may keep it. The text font is one that themes share: [src/design/fonts](../../../fonts/README.md).

`fraunces.woff2` is the prototype's file (`prototype/themes/family-binder/fonts/`), cut to what the theme uses, which makes it 27 KB instead of 121 KB: weight 620, full softness, no wonky letters, optical size 14 to 48. The stylesheet calls it "Binder Display", because Sticker Chart has a heavier cut of the same font.

To cut it again, with [fontTools](https://github.com/fonttools/fonttools) (`pip install fonttools brotli`):

```sh
fonttools varLib.instancer fraunces-latin-var.woff2 SOFT=100 WONK=0 wght=620 opsz=14:48 -o cut.ttf
fonttools ttLib.woff2 compress cut.ttf
```
