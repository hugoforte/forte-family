# The font that themes share

Atkinson Hyperlegible Next is under the SIL Open Font License, whose text stands beside it: [OFL-AtkinsonHyperlegibleNext.txt](OFL-AtkinsonHyperlegibleNext.txt). It does not reserve its name, so a cut version may keep it.

It is the prototype's file (`prototype/themes/sticker-chart/fonts/`), cut to the weights the themes use, 400 to 800, which makes it 27 KB instead of 34 KB. To cut it again, with [fontTools](https://github.com/fonttools/fonttools) (`pip install fonttools brotli`):

```sh
fonttools varLib.instancer atkinson-hyperlegible-next.woff2 wght=400:800 -o cut.ttf
fonttools ttLib.woff2 compress cut.ttf
```

A font that one theme uses is in that theme's own folder.
