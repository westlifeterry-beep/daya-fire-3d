# 大雅分隊 3D 限高與路寬地圖（試作）

以 [MapLibre GL JS](https://maplibre.org/) 把大雅分隊既有的限高、路寬、消防栓與水源資料，套在可傾斜的 3D 地圖上。

在倉庫根目錄用任何靜態網站伺服器開啟即可，例如：

```
python3 -m http.server 8080
```

然後用手機或瀏覽器打開該位址。

- 底圖：OpenFreeMap Liberty（無需 API key）。若載入失敗會改用 OpenStreetMap 圖磚。
- 路寬顏色來自臺中市政府「臺中市道路寬度」大雅區全部有寬度的路段。
- 限高立體柱體高度等於限高公尺數，並依可編輯的車高判斷能否通過。預設車高：救護車 2.6 m、水箱車 3.3 m、雲梯車 3.8 m。
- 這是試作版，通行請以現場狀況為準。

資料建置：`build_data.py`（需 pyproj、shapely），原始資料在既有的 `/workspace/daya-map`。
