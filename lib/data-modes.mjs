export const DEFAULT_DATA_MODE = 'raw';
export const DATA_MODES = /** @type {const} */ ([
  {id: 'raw', zh: '原始值', en: 'Original values'},
  {id: 'both', zh: '原始值＋即時計算係數', en: 'Original + coefficient calculation'},
  {id: 'personal', zh: '原始值＋我的校正參數', en: 'Original + my calibration parameters'},
  {id: 'archived', zh: '歷史原始封存（本機）', en: 'Archived original measurements (local)'},
  {id: 'processed', zh: '已完成清理與校正（六項規則）', en: 'Completed cleaning + calibration'},
]);
export const GROUP_DATA_MODES = DATA_MODES.filter(mode => mode.id !== DEFAULT_DATA_MODE);
