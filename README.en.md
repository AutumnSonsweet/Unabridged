<div align="center">
  <img src="docs/mark.svg" width="96" alt="">
  <h1>Unabridged</h1>
  <p>A dictionary that gets thicker the more you look up.</p>
  <p>
    <a href="https://autumnsonsweet.github.io/Unabridged/en/"><b>Try it</b></a> |
    <a href="README.md">简体中文</a>
  </p>
  <br>
  <img src="docs/en-desktop.png" width="720" alt="“I'm sorry” opened three layers deep, each definition tagged with the word it replaced">
</div>

<br>

Every word of your sentence becomes its dictionary definition, every word of that becomes its own, and so on down.

## Run locally

You need Node 24.

```sh
npm ci
npm run dev    # http://localhost:5174/Unabridged/en/
npm test
```

## License

The code is under the [MIT License](LICENSE). The dictionary data is adapted from [Wiktionary](https://www.wiktionary.org/), extracted by [Wiktextract](https://github.com/tatuylonen/wiktextract) and published on [kaikki.org](https://kaikki.org/), and is released under CC BY-SA 4.0; see [data/LICENSE](data/LICENSE) and [data/en/LICENSE](data/en/LICENSE).
