# Open-source Scriptable scripts for iOS Widgets

参考文档：

- [Scriptable API 文档](https://docs.scriptable.app/)
- [记账快捷指令对接说明](./docs/ledger-shortcut.md)
<!-- - [图片合并网站](https://fulicat.com/lab/pintu/) -->

## 使用示例

```javascript
// 配置
const config = {
  name: 'World',
};
// 加载脚本
const url = 'https://cdn.jsdelivr.net/npm/@showlotus/open-scriptable@latest/dist/hello-world.js';
const code = await new Request(url).loadString();
// 执行脚本
const render = new Function(code)();
await render(config);
```

组件配置有两条通道，按字段逐项覆盖：**小组件参数 > config > 内置默认值**。

- `config`：脚本级配置，写在加载脚本里，修改会影响所有指向该脚本的小组件
- **小组件参数**：iOS 小组件配置界面中每个组件实例各自填写，同一份脚本可展示不同内容；段含 `=` 按 `key=value` 解析（key 与 config 字段同名），其余落到组件约定的参数格式

<div>
  <img src="./res/hello-world/light.png" alt="light" width="300">
  <img src="./res/hello-world/dark.jpeg" alt="dark" width="300">
</div>

## 组件列表

### 倒计时组件

```js
const url = 'https://cdn.jsdelivr.net/npm/@showlotus/open-scriptable@latest/dist/count-down.js';
const code = await new Request(url).loadString();
const render = new Function(code)();
await render();
```

小组件参数格式（中英文逗号分段，顺序无关）：

- **日历类型**：只显示指定类型的日历事件，多个类型用 `/` 分隔（如 `节假日/生日`），留空显示全部
- **布局**：`double`/`双列` 为两列布局（中号 2 列 × 3 行、大号 2 列 × 7 行），默认 `single`/`单列` 单列；布局关键词免 key，直接识别为布局
- **key=value**：按字段指定，key 为 `calendarTypes`、`layout`、`theme`（与 config 字段同名），如 `calendarTypes=节假日,layout=double`

示例：`节假日,double`、`节假日,双列`、`双列`、`calendarTypes=节假日` 效果等价；旧格式 `日历类型,布局` 保持兼容

使用指南：[【iOS】倒计时小组件可以自动关联日历啦✨ - showlotus](https://www.xiaohongshu.com/discovery/item/693ad4e1000000001b0213f9?source=webshare&xhsshare=pc_web&xsec_token=AB7rXUtVvD9i-FRNDkZ48ctiVz2JxS_fcZY2waWv-enoA=&xsec_source=pc_share)

<!-- <div>
  <img src="./res/count-down/light.jpeg" alt="light" width="300">
  <img src="./res/count-down/dark.jpeg" alt="dark" width="300">
</div> -->

<div>
  <img src="./res/count-down/light-v2.jpeg" alt="light" width="300">
  <img src="./res/count-down/dark-v2.jpeg" alt="dark" width="300">
</div>

<!-- ### 月度消费组件 -->

## 开发

```bash
# 安装依赖
pnpm install

# 启动开发服务器
pnpm dev
```

在 Scriptable 中加载 `http://192.168.5.6:3000/src/hello-world.ts` 脚本，即可看到效果。

```js
// 加载脚本
const url = 'http://192.168.5.6:3000/src/hello-world.ts';
const code = await new Request(url).loadString();
// 执行脚本
const render = new Function(code);
await render();
```

## 类型提示（可选）

仓库中的 `scriptable.d.ts` 包含 Scriptable 全部 API 的中文 JSDoc 类型定义，随 npm 包发布。在自己电脑上编写脚本时，通过以下方式即可在 VSCode 中获得完整的代码补全、参数签名和悬停文档（`ListWidget`、`Font`、`Request` 等）：

1. 安装本包：

```bash
pnpm add -D @showlotus/open-scriptable
```

2. 在脚本文件开头添加引用（文件需以 `.js` 结尾并开启 `// @ts-check`）：

```js
// @ts-check
/// <reference types="@showlotus/open-scriptable/scriptable" />

const widget = new ListWidget();
widget.backgroundColor = Color.dynamic(new Color('#FFFFFF'), new Color('#1c1c1e'));
```

3. 在项目根目录添加 `jsconfig.json`，排除 DOM lib（Scriptable API 与浏览器 DOM 存在同名全局，如 `Image`、`Request`，不排除会产生重复声明报错）：

```json
{
  "compilerOptions": {
    "checkJs": true,
    "lib": ["ES2022"]
  }
}
```
