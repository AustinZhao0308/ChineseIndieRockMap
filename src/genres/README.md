# 风格探索

网页入口为 /genres，初次以 Shoegaze 展示分支、融合与影响。每个风格有可分享的独立路径，城市与是否包含子风格分别记在 city 和 scope=tree。桌面左侧和手机上方共用一张可缩放的线路图，桌面分隔线支持拖动、方向键和双击复位。右侧链接、全部关联和搜索也可通过键盘操作。

## 资料和口径

本轮的离线核对表使用 V5，参考 [MusicBrainz 风格间关系定义](https://musicbrainz.org/relationships/genre-genre) 和[数据快照](https://huggingface.co/datasets/tompipe/musicbrainz/tree/d53149c3f1764dd5161d974b367e9cf3415abb4b)。原始关系、出处和本站编辑选择分别保留在核对表内。MusicBrainz 的[数据许可说明](https://musicbrainz.org/doc/About/Data_License)只适用于其对应数据。

- labels.json 每项依次为正式名称、中文名、检索别名。保留词间空格、重音和标点，仅收录指向唯一词条的写法。未识别的原文照常显示。
- overrides.json 仅保留不能靠通用规则还原的人工判断。乐队编号与原文经整理后的值必须同时匹配。新的填报优先，后续若更改历史风格，需复核对应条目。
- relations.json 每条依次为起点、关系、终点。只有「分支」用于递归筛选，按乐队编号去重。「融合」「影响」「场景」「地域」「关联」只供浏览。位置远近不表示出现年代。地图缩小时显示更远的分支，展开「全部关联」可查看完整清单。Noise Experimental 是站内选定的 Noise 子风格。
- positions.json 是固定的全图布局。进入风格页面后才加载关系和坐标。放大后展开部分相邻节点，点「全部关联」可查阅所有直接关系。

- listening.json 保存中文听感介绍。词条没有专文时，按实际谱系显示上下游。两项资料都没有时明确提示待补充。

## 更新

从仓库根目录执行 `node --import tsx scripts/import-genres.mjs 路径/genres.json`，输入为已核对完成的完整导出。该脚本仅生成上述前三个文件。词表或关系变化时，再按[坐标生成说明](../../scripts/genre-layout/README.md)重建布局。最后运行 `npm test`、`npm run lint` 和 `npm run build`。

乐队列表通过 GET /api/genres/bands 读取公开资料，按干杯数降序、名称升序显示。地图、演出和乐队详情共用标签解析规则。浏览时不回写数据库。编辑时共用 GenrePicker，报名、勘误、审核、后台、导入及播放器风格标签共用 selectedGenres 校验。未修改的历史字段原样保留，新增或改动的风格仅保存词表正式名称，以「 / 」连接。
