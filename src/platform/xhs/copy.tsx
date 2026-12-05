// 小红书小工具版的文案：不放任何外链和个人联系方式，有问题在小工具挂载的笔记下留言。
// 用户协议写给普通用户看，短句、不堆法律腔；不构成法律意见。改了内容就同时改 updated 日期。
import type { Copy } from '../types';
import OFL_FUSION from '../../licenses/fusion-pixel-OFL.txt?raw';
import OFL_ROUNDED from '../../licenses/resource-han-rounded-OFL.txt?raw';
import OFL_HUANGYOU from '../../licenses/zcool-qingke-huangyou-OFL.txt?raw';
import OFL_SMILEY from '../../licenses/smiley-sans-OFL.txt?raw';

export const copy: Copy = {
  storageFull: what => `存储空间满了，${what}。到「我的收藏」删掉几张再试。`,
  crashHint: '关掉小工具重新打开通常就好了。如果一直这样，可以在笔记下留言告诉我们。',
  uploadHint: null,
  exportLabel: '存相册',
  exportingLabel: '存相册',
  exportTitle: '保存高清图纸到相册',
  sheetExportLabel: '存相册',
  viewerHint: '',
  viewerHintSizes: n => `该图纸有${'零一两三四五六七八九'[n] ?? n}个尺寸，记得勾选合适的豆板尺寸，再点击按钮哦`,
  mineNote: '', // 页脚已经写了「图片只在你的手机里处理」，这里不再重复
  colorPicked: code => `已选 ${code}，回做豆图直接画`,
  colorsHint: '点色卡选色号，回到做豆图直接画',
  colorsFaq: '点任意一张色卡就会选中这个色号，回到做豆图时画笔直接用它。',
  removeBgHint: '纯色、白底背景能去掉；复杂背景先在相册里抠好',
  cutoutFailed: '没找到明显的主体，已保留背景。',
  cutoutUnsupported: '这张图背景比较复杂，没法自动去掉。可以先在手机相册里把主体抠出来，再传进来。',
  cutoutError: '抠图没成功，已保留背景。在「调整」里关掉再打开「移除背景」可以重试。',
  cutoutLoading: '',
  terms: {
    version: '2026-11-04',
    updated: '2026-11-14',
    intro: '欢迎使用 DouDou。DouDou 是一个免费的拼豆图纸小工具，由个人开发者维护（以下简称“我们”），提供图片转拼豆图纸、在线编辑图纸、现成图纸库和 MARD 色卡查询等功能。',
    readFirst: '请在使用前阅读本协议，特别是第 2 至 4 节关于图片和作品版权的说明。如有疑问，可以在小工具所在的笔记下留言。',
    sections: [
      {
        title: '01 · 服务说明',
        body: [
          'DouDou 是小红书上的一个免费小工具，不需要另外注册账号。',
          '所有功能都在你的手机里运行：识别图片、生成和编辑图纸都在你的设备上完成，不经过我们的服务器。',
        ],
      },
      {
        title: '02 · 你上传的图片',
        body: [
          '你选择的图片只在手机本地处理，不会上传，我们也看不到。',
          '请确保你有权使用上传的图片。动漫角色、品牌形象和他人创作的作品可能受版权或商标保护。',
          'DouDou 只提供转换工具，不授予原图的使用权。因上传、使用或传播图片及生成的图纸而产生的侵权责任，由使用者依法承担。',
        ],
      },
      {
        title: '03 · 生成的图纸',
        body: [
          '生成图纸不代表获得了原图的版权或商业使用授权。涉及他人作品时，公开传播、售卖或其他商业使用前请先取得授权。',
          '色号按 MARD 公开色卡换算，屏幕颜色和实物会有差异，用量请以实物为准。',
        ],
      },
      {
        title: '04 · 图纸库',
        body: [
          '图纸库中的作品都注明了作者和出处，仅供个人学习和手作参考，不代表已获得商业使用授权。其中涉及动漫、游戏角色的图纸，角色形象的权利归原权利人所有。',
          '如果你认为某张图纸侵犯了你的权益，请在小工具所在的笔记下留言，附上作品和权属说明，核实后我们会尽快移除。',
        ],
      },
      {
        title: '05 · 隐私',
        body: [
          '我们不收集你的个人信息：不使用统计工具，也不会把你的图片和操作发给任何第三方。',
          '你的收藏、未保存的草稿、深浅色偏好和界面设置，只保存在这台手机的小工具存储里，我们看不到。卸载小红书或清除数据会把它们一并删除。',
          '小工具运行在小红书 App 里，小红书按其隐私政策处理你使用 App 的相关信息。',
        ],
      },
      {
        title: '06 · 开源许可与商标',
        body: [
          '用到的第三方组件和字体按各自的协议使用：界面框架 React（MIT 协议，Copyright (c) Meta Platforms, Inc. and affiliates）；文字工具的字体 Fusion Pixel Font、Resource Han Rounded、站酷庆科黄油体、得意黑（都是 SIL Open Font License 1.1，全文见下）。',
          'MARD 是其权利人的商标。DouDou 是独立开发的工具，与 MARD 没有官方关联。',
          <details className="license"><summary>字体许可全文</summary><pre>{[OFL_FUSION, OFL_ROUNDED, OFL_HUANGYOU, OFL_SMILEY].join('\n\n')}</pre></details>,
        ],
      },
      {
        title: '07 · 免责与变更',
        body: [
          '工具按现状提供。我们会尽力保证正常运行，但不保证转换结果完全准确，或适用于所有用途。在法律允许的范围内，我们不对使用本工具造成的损失承担责任。',
          '协议更新时会修改顶部的更新日期，重要变化会在页面上明显提示。',
        ],
      },
      {
        title: '08 · 联系我们',
        body: [
          '遇到问题、发现侵权内容，或者有任何建议，都欢迎在小工具所在的笔记下留言。',
          '感谢你使用 DouDou，也期待我们一起创作更多好玩有趣的作品。❤️',
        ],
      },
    ],
  },
  footer: <>图片只在你的手机里处理，不会上传 · <a href="#/terms">用户协议与开源许可</a></>, // 字体出处和许可全文在用户协议「06 · 开源许可与商标」
  repoUrl: null,
};
