<div align="center">
  <img src="docs/mark.svg" width="96" alt="">
  <h1>套娃词典</h1>
  <p>一本越查越厚的词典。</p>
  <p>
    <a href="https://autumnsonsweet.github.io/Unabridged/"><b>在线使用</b></a> |
    <a href="README.en.md">English</a>
  </p>
  <br>
  <img src="docs/zh-desktop.png" width="720" alt="“我错了”展开到第 3 层，每段释义前的小字是它替换掉的词">
</div>

<br>

句子里的每个词都换成它在词典里的释义，释义里的词再换成释义，一层层展开下去。

## 本地运行

需要 Node 24。

```sh
npm ci
npm run dev    # http://localhost:5174/Unabridged/
npm test
```

## 许可

代码采用 [MIT 许可证](LICENSE)。词典数据改编自[维基词典](https://www.wiktionary.org/)，由 [Wiktextract](https://github.com/tatuylonen/wiktextract) 提取、[kaikki.org](https://kaikki.org/) 发布，采用 CC BY-SA 4.0 许可，详见 [data/LICENSE](data/LICENSE)。
