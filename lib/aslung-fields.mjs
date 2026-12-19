export const MYSQL_CHANNEL_ALIASES = {
  ch1:'PM1_G3', ch2:'PM2.5_G3', ch3:'PM10_G3', ch4:'temperature', ch5:'rh', ch6:'co2', ch7:'battery',
  ch8:'acc_x', ch9:'acc_y', ch10:'acc_z', ch11:'gps', ch12:'gps_speed', ch13:'gps_direction', ch14:'gps_height',
  ch21:'air_pressure', ch22:'noise1', ch23:'noise2', ch24:'noise3',
  ch29:'PM1_GSA', ch30:'PM2.5_GSA', ch31:'PM10_GSA',
  ch32:'Num_0.3_GSA', ch33:'Num_0.5_GSA', ch34:'Num_1.0_GSA',
  ch35:'Num_2.5_GSA', ch36:'Num_5.0_GSA', ch37:'Num_10_GSA',
};
export const MYSQL_RAW_PROJECTION = 'rawdata.*, uid AS aslung_id, ' +
  Object.entries(MYSQL_CHANNEL_ALIASES).map(([source, alias]) => source+' AS `'+alias+'`').join(', ');

export const EXPORT_TIMESTAMP_FORMAT = 'YYYY/MM/DD HH:MM:SS';
export const MYSQL_FIELD_MAPPINGS = [
  {mysql:'time', output:'timestamp', format:'datetime (UTC+0), '+EXPORT_TIMESTAMP_FORMAT},
  {mysql:'id', output:'id', format:''},
  {mysql:'uid', output:'aslung_id', format:''},
  ...Object.entries(MYSQL_CHANNEL_ALIASES).map(([mysql,output])=>({mysql,output,format:''})),
];

export function exportTimestamp(timestamp) {
  if(typeof timestamp!=='string'||!Number.isFinite(Date.parse(timestamp)))return timestamp;
  return new Date(timestamp).toISOString().slice(0,19).replaceAll('-','/').replace('T',' ');
}
