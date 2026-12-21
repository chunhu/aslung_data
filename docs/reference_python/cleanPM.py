import numpy as np
import pandas as pd
from RCEC_lib.lib import getHour
from functools import reduce
# from run import GhostCriteria
def GhostCriteria():
    value = 10
    return value
gpeak = GhostCriteria()

#PM三個數值相同，且原始資料大於50；或原始資料<1 均以缺漏值處理
def SetPMNa(d1, d2,d3):
    d1 = float(d1)
    d2 = float(d2)
    d3 = float(d3)
    try:
        if (d1==d3 and d2==d3 and d1==d3 and d1>50) or (d1 < 1):
            d1=np.nan
        else:
            pass
    except:
        pass
    return d1

def clean_pm25(pm25_clean_forward,pm25_clean_backward):
    _ret = np.nanmax([pm25_clean_forward,pm25_clean_backward])
    return _ret

def clean_pm(d1,d2):
    _ret = np.nan
    if ~np.isnan(d1):
        _ret = d2
    return _ret

def clean_pm10(row):
    _ret = np.nan
    if ~np.isnan(row['pm25_clean']):
        _ret = row['pm10']
    return _ret

def shift_in_row(database, Sensor='G3'):
    database['pm25_d1'] = database['PM2.5_clean_%s'%Sensor].shift(1)
    database['pm25_d2'] = database['PM2.5_clean_%s'%Sensor].shift(2)
    database['pm25_d3'] = database['PM2.5_clean_%s'%Sensor].shift(3)
    database['pm25_d4'] = database['PM2.5_clean_%s'%Sensor].shift(4)
    database['pm25_d5'] = database['PM2.5_clean_%s'%Sensor].shift(5)
    return database

def ratio_in_row(d1,d2):
    _ret = np.nan
    ratio_front =  d1 / d2
    if (ratio_front<int(gpeak)) :
        _ret = d1
    else:
        _ret = np.nan
    #print("Ghost Peak: ",gpeak)
    return _ret

# if PM sample size < 2/3 per hour, Set PM value to NULL
def SetNanHour(df_hour, time_col, log_interval, PM_data,PM='pm25'):
    hour=getHour(time_col)
    HourSample1=60*(60/int(log_interval))
    HourSample_df=df_hour.loc[df_hour['Hour']==hour].reset_index(drop=True)
    HourSample2=HourSample_df[PM][0]
    if (HourSample2/HourSample1) > (2/3):
        return PM_data
    else:
        return np.nan



def PM1AsPM25(cPM1, cPM25):
    # print(cPM1)
    # if cPM1=="":
    #     cPM1 = np.nan
    # elif cPM1==np.NaN:
    #     cPM1 = np.nan
    # elif float(cPM1)>float(cPM25):
    #     cPM1=cPM25
    # else:
    #     pass
    try:
        if float(cPM1) > float(cPM25):
            cPM1 = cPM25
    except:
        pass
    return cPM1


def RemovePMGhosPeak_SD(csv_data):
    # print("刪除G3 Sensor 原始資料 >50 且 PM1=PM2.5=PM10 或是 PM <1 的異常值")
    # 刪除 >50 且 PM1=PM2.5=PM10的原始資料異常值
    def SensorPeak(csv_data,Sensor='G3',PM1='PM1_G3', PM25='PM2.5_G3', PM10='PM10_G3'):
        if Sensor=='G3':
            try:
                df=csv_data[['datatime','pm1','pm25','pm10']].copy()
            except:
                df = csv_data[['datatime(UTC+0)', 'pm1', 'pm25', 'pm10']].copy()
            df = df.rename(columns={"pm1": "PM1_G3", "pm25": "PM2.5_G3", "pm10": "PM10_G3"})
        elif Sensor=='GSA':
            try:
                df = csv_data[['datatime', '2_pm1', '2_pm25', '2_pm10']].copy()
            except:
                df = csv_data[['datatime(UTC+0)', '2_pm1', '2_pm25', '2_pm10']].copy()
            df = df.rename(columns={"2_pm1": "PM1_GSA", "2_pm25": "PM2.5_GSA", "2_pm10": "PM10_GSA"})
        df['PM1_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM1], row[PM25], row[PM10]), axis=1)
        df['PM2.5_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM25], row[PM10], row[PM1]), axis=1)
        df['PM10_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM10], row[PM1], row[PM25]), axis=1)
        df['PM2.5_clean_%s'%Sensor]=df['PM2.5_c_%s'%Sensor]
        # 刪除剩下無法刪除之資料開始
        df_1=df.copy()
        for i in range(5):
            df_1 = shift_in_row(df_1, Sensor=Sensor)
            df_1['mean_front'] = df_1.loc[:,
                                       ['pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5']].mean(axis=1)
            df_1['PM2.5_clean_%s'%Sensor] = df_1.apply(lambda row:ratio_in_row(row['PM2.5_c_%s'%Sensor], row['mean_front']), axis=1)
        df_2 = df.sort_index(ascending=False).copy()
        for i in range(5):
            df_2 = shift_in_row(df_2, Sensor=Sensor)
            df_2['mean_front'] = df_2.loc[:,
                                       ['pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5']].mean(axis=1)
            df_2['PM2.5_clean_%s'%Sensor] = df_2.apply(lambda row:ratio_in_row(row['PM2.5_c_%s'%Sensor], row['mean_front']), axis=1)
        df_2 = df_2.sort_index(ascending=True)
        df['PM2.5_clean_forward_%s'%Sensor] = df_1['PM2.5_clean_%s'%Sensor]
        df['PM2.5_clean_backward_%s'%Sensor] = df_2['PM2.5_clean_%s'%Sensor]
        df['PM2.5_clean_%s'%Sensor] = df.apply(lambda row:clean_pm25(row['PM2.5_clean_forward_%s'%Sensor], row['PM2.5_clean_backward_%s'%Sensor]), axis=1)
        df['PM1_clean_%s' % Sensor] = df.apply(lambda row: clean_pm(row['PM2.5_clean_%s' % Sensor], row['PM1_%s' % Sensor]), axis=1)
        df['PM10_clean_%s' % Sensor] = df.apply(lambda row: clean_pm(row['PM2.5_clean_%s' % Sensor], row['PM10_%s' % Sensor]), axis=1)
        return df
    G3_df=SensorPeak(csv_data,Sensor='G3',PM1='PM1_G3', PM25='PM2.5_G3', PM10='PM10_G3')
    # print("G3")
    # print(G3_df.head())
    try:
        GSA_df=SensorPeak(csv_data,Sensor='GSA',PM1='PM1_GSA', PM25='PM2.5_GSA', PM10='PM10_GSA')
        df_all = [csv_data, G3_df, GSA_df]
        try:
            df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime'), df_all)
        except:
            df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime(UTC+0)'), df_all)
    except:
        df_all = [csv_data, G3_df]
        try:
            df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime'), df_all)
        except:
            df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime(UTC+0)'), df_all)

    # print("GSA")
    return df_final



def RemovePMGhosPeak_database(csv_data):
    # print("刪除G3 Sensor 原始資料 >50 且 PM1=PM2.5=PM10 或是 PM <1 的異常值")
    # 刪除 >50 且 PM1=PM2.5=PM10的原始資料異常值
    def SensorPeak(csv_data,Sensor='G3',PM1='pm1', PM25='pm2.5', PM10='pm10'):
        if Sensor=='G3':
            print(csv_data.head(5))
            df=csv_data[['datatime(UTC+0)','pm1','pm2.5','pm10']].copy()
            print(df.head(5))
            df = df.rename(columns={'pm1': "PM1_G3", 'pm2.5': "PM2.5_G3", 'pm10': "PM10_G3"})
            PM1="PM1_G3"
            PM25="PM2.5_G3"
            PM10="PM10_G3"
        elif Sensor=='GSA':
            df = csv_data[['datatime(UTC+0)', '2_pm1', '2_pm25', '2_pm10']].copy()
            df = df.rename(columns={"2_pm1": "PM1_GSA", "2_pm25": "PM2.5_GSA", "2_pm10": "PM10_GSA"})
            PM1="PM1_GSA"
            PM25="PM2.5_GSA"
            PM10="PM10_GSA"


        df['PM1_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM1], row[PM25], row[PM10]), axis=1)
        df['PM2.5_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM25], row[PM10], row[PM1]), axis=1)
        df['PM10_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM10], row[PM1], row[PM25]), axis=1)
        df['PM2.5_clean_%s'%Sensor]=df['PM2.5_c_%s'%Sensor]
        # 刪除剩下無法刪除之資料開始
        # print("刪除剩下無法刪除之資料開始")
        df_1=df.copy()
        for i in range(5):
            df_1 = shift_in_row(df_1, Sensor=Sensor)
            df_1['mean_front'] = df_1.loc[:,
                                       ['pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5']].mean(axis=1)
            df_1['PM2.5_clean_%s'%Sensor] = df_1.apply(lambda row:ratio_in_row(row['PM2.5_c_%s'%Sensor], row['mean_front']), axis=1)
        #df_1=df_1.drop(columns=['mean_front', 'pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5'])
        #print(df_1.head(10))

        df_2 = df.sort_index(ascending=False).copy()
        for i in range(5):
            df_2 = shift_in_row(df_2, Sensor=Sensor)
            df_2['mean_front'] = df_2.loc[:,
                                       ['pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5']].mean(axis=1)
            df_2['PM2.5_clean_%s'%Sensor] = df_2.apply(lambda row:ratio_in_row(row['PM2.5_c_%s'%Sensor], row['mean_front']), axis=1)

        df_2 = df_2.sort_index(ascending=True)
        #df_2 = df_2.drop(columns=['mean_front', 'pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5'])
        #print(df_2.head(10))

        df['PM2.5_clean_forward_%s'%Sensor] = df_1['PM2.5_clean_%s'%Sensor]
        df['PM2.5_clean_backward_%s'%Sensor] = df_2['PM2.5_clean_%s'%Sensor]
        df['PM2.5_clean_%s'%Sensor] = df.apply(lambda row:clean_pm25(row['PM2.5_clean_forward_%s'%Sensor], row['PM2.5_clean_backward_%s'%Sensor]), axis=1)
        df['PM1_clean_%s' % Sensor] = df.apply(lambda row: clean_pm(row['PM2.5_clean_%s' % Sensor], row['PM1_%s' % Sensor]), axis=1)
        df['PM10_clean_%s' % Sensor] = df.apply(lambda row: clean_pm(row['PM2.5_clean_%s' % Sensor], row['PM10_%s' % Sensor]), axis=1)
        return df

    G3_df=SensorPeak(csv_data,Sensor='G3',PM1='pm1', PM25='pm2.5', PM10='pm10')
    try:
        GSA_df=SensorPeak(csv_data,Sensor='GSA',PM1='PM1_GSA', PM25='PM2.5_GSA', PM10='PM10_GSA')
        df_all = [csv_data, G3_df, GSA_df]
        df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime(UTC+0)'), df_all)
    except:
        df_all = [csv_data, G3_df]
        df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime(UTC+0)'), df_all)

    # print("GSA")
    # print(GSA_df.head())
    return df_final



def RemovePMGhosPeak_database_aws(csv_data):
    # print("刪除G3 Sensor 原始資料 >50 且 PM1=PM2.5=PM10 或是 PM <1 的異常值")
    # 刪除 >50 且 PM1=PM2.5=PM10的原始資料異常值
    def SensorPeak(csv_data,Sensor='G3',PM1='PM1_G3', PM25='PM2.5_G3', PM10='PM10_G3'):
        if Sensor=='G3':
            #print(csv_data.head(5))
            df=csv_data[['datatime(UTC+0)','PM1_G3','PM2.5_G3','PM10_G3']].copy()
            #print(df.head(5))
            #df = df.rename(columns={'pm1': "PM1_G3", 'PM2.5_G3': "PM2.5_G3", 'pm10': "PM10_G3"})
            PM1="PM1_G3"
            PM25="PM2.5_G3"
            PM10="PM10_G3"
        elif Sensor=='GSA':
            df = csv_data[['datatime(UTC+0)', 'PM1_GSA', 'PM2.5_GSA', 'PM10_GSA']].copy()
            #df = df.rename(columns={"2_pm1": "PM1_GSA", "2_pm25": "PM2.5_GSA", "2_pm10": "PM10_GSA"})
            PM1="PM1_GSA"
            PM25="PM2.5_GSA"
            PM10="PM10_GSA"


        df['PM1_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM1], row[PM25], row[PM10]), axis=1)
        df['PM2.5_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM25], row[PM10], row[PM1]), axis=1)
        df['PM10_c_%s'%Sensor] = df.apply(lambda row: SetPMNa(row[PM10], row[PM1], row[PM25]), axis=1)
        df['PM2.5_clean_%s'%Sensor]=df['PM2.5_c_%s'%Sensor]
        # 刪除剩下無法刪除之資料開始
        # print("刪除剩下無法刪除之資料開始")
        df_1=df.copy()
        for i in range(5):
            df_1 = shift_in_row(df_1, Sensor=Sensor)
            df_1['mean_front'] = df_1.loc[:,
                                       ['pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5']].mean(axis=1)
            df_1['PM2.5_clean_%s'%Sensor] = df_1.apply(lambda row:ratio_in_row(row['PM2.5_c_%s'%Sensor], row['mean_front']), axis=1)
        #df_1=df_1.drop(columns=['mean_front', 'pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5'])
        #print(df_1.head(10))

        df_2 = df.sort_index(ascending=False).copy()
        for i in range(5):
            df_2 = shift_in_row(df_2, Sensor=Sensor)
            df_2['mean_front'] = df_2.loc[:,
                                       ['pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5']].mean(axis=1)
            df_2['PM2.5_clean_%s'%Sensor] = df_2.apply(lambda row:ratio_in_row(row['PM2.5_c_%s'%Sensor], row['mean_front']), axis=1)

        df_2 = df_2.sort_index(ascending=True)
        #df_2 = df_2.drop(columns=['mean_front', 'pm25_d1', 'pm25_d2', 'pm25_d3', 'pm25_d4', 'pm25_d5'])
        #print(df_2.head(10))

        df['PM2.5_clean_forward_%s'%Sensor] = df_1['PM2.5_clean_%s'%Sensor]
        df['PM2.5_clean_backward_%s'%Sensor] = df_2['PM2.5_clean_%s'%Sensor]
        df['PM2.5_clean_%s'%Sensor] = df.apply(lambda row:clean_pm25(row['PM2.5_clean_forward_%s'%Sensor], row['PM2.5_clean_backward_%s'%Sensor]), axis=1)
        df['PM1_clean_%s' % Sensor] = df.apply(lambda row: clean_pm(row['PM2.5_clean_%s' % Sensor], row['PM1_%s' % Sensor]), axis=1)
        df['PM10_clean_%s' % Sensor] = df.apply(lambda row: clean_pm(row['PM2.5_clean_%s' % Sensor], row['PM10_%s' % Sensor]), axis=1)
        return df
    G3_df=SensorPeak(csv_data,Sensor='G3',PM1='pm1', PM25='pm2.5', PM10='pm10')
    G3_df = G3_df.drop(columns = ['PM1_G3', 'PM2.5_G3', 'PM10_G3'])
    try:
        GSA_df=SensorPeak(csv_data,Sensor='GSA',PM1='PM1_GSA', PM25='PM2.5_GSA', PM10='PM10_GSA')
        GSA_df = GSA_df.drop(columns=['PM1_GSA', 'PM2.5_GSA', 'PM10_GSA'])
        df_all = [csv_data, G3_df, GSA_df]
        df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime(UTC+0)'), df_all)
    except:
        df_all = [csv_data, G3_df]
        df_final = reduce(lambda left, right: pd.merge(left, right, on='datatime(UTC+0)'), df_all)

    # print("GSA")
    # print(GSA_df.head())
    return df_final















def CheckHourData(csv_data, time_col,log_interval):
    csv_data['Hour'] = csv_data.apply(lambda row: getHour(row[time_col]), axis=1)
    HourCount = csv_data[['Hour', 'cPM1', 'cPM2.5']]
    HourCount = HourCount.groupby(HourCount['Hour']).count().reset_index()
    csv_data['cPM1'] = csv_data.apply(
        lambda row: SetNanHour(HourCount, row[time_col], log_interval, row['cPM1'], PM='cPM1'), axis=1)
    csv_data['cPM2.5'] = csv_data.apply(
        lambda row: SetNanHour(HourCount, row[time_col], log_interval, row['cPM2.5'], PM='cPM2.5'), axis=1)
    # csv_data = csv_data.drop(
    #     columns=['pm25_clean_backward', 'pm25_clean_forward', 'pm1_c', 'pm25_c', 'pm10_c', 'pm1_clean',
    #              'pm25_clean', 'pm10_clean', 'Hour'])
    return csv_data

# if PM sample size < 2/3 per hour, Set PM value to NULL
def SetNanHour(df_hour, time_col, log_interval, PM_data,PM='pm25'):
    hour=getHour(time_col)
    HourSample1=60*(60/int(log_interval))
    HourSample_df=df_hour.loc[df_hour['Hour']==hour].reset_index(drop=True)
    HourSample2=HourSample_df[PM][0]
    if (HourSample2/HourSample1) > (2/3):
        return PM_data
    else:
        return np.nan

def PM1AsPM25(cPM1, cPM25):
    if float(cPM1)==np.nan:
        pass
    elif float(cPM1)>float(cPM25):
        cPM1=cPM25
    return cPM1

def as_data_cleaning(rawPM1,rawPM25,rawPM10,cPM,up_limit):
    if float(rawPM1) > 50:
        rawMean = (float(rawPM1) + float(rawPM25) + float(rawPM10)) / 3
        value = abs(float(rawPM1) - rawMean)
        if value <= up_limit:
            return np.nan
        else:
            return cPM
    else:
        return cPM