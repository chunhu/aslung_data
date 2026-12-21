# ASLUNG 六階段清理與校正原始 Python 參考檔（RCEC_lib）

本目錄保存系統六項清理與校正規則（`lib/measurement-processing.mjs`）改寫前所參考的原始 Python 程式，供日後演算法對照與查核留存（網站執行時期不直接呼叫本目錄檔案）：

- `cleanPM.py`：PM 三通道同值 > 50 與 < 1 排除、前後向 Ghost Peak 去尖峰、PM1 不高於 PM2.5 與近似同值排除（`as_data_cleaning`）。
- `cal_PM.py`：依設備、通道與時間區間套用分段線性校正（`slope1`/`intercept1`、`break_point1`、`slope2`/`intercept2`），負值歸空。
- `cal_factor_2s.py`：早期從 Google Apps Script 讀取校正係數表之參考實作（現行網站已改由 `lib/calibration-google.mjs` 同步 Google 試算表並存入 SQLite）。
- `segmented_regress_lib_AI.py`：離線以 `pwlf` 計算分段線性迴歸係數之參考實作。
