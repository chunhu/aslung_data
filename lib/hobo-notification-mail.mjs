import nodemailer from 'nodemailer';
export function hoboNotificationSender(d){
 const exists=d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='alert_settings'").get();
 const s=exists?d.prepare('SELECT smtp_host,smtp_port,smtp_user,smtp_pass,smtp_from FROM alert_settings WHERE id=1').get():null;
 if(!s?.smtp_host||!(s.smtp_from||s.smtp_user))return {configured:false};
 const transport=nodemailer.createTransport({host:s.smtp_host,port:Number(s.smtp_port)||587,secure:Number(s.smtp_port)===465,requireTLS:Number(s.smtp_port)!==465,...(s.smtp_user?{auth:{user:s.smtp_user,pass:s.smtp_pass}}:{}),connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
 return {configured:true,send:message=>transport.sendMail({from:s.smtp_from||s.smtp_user,...message})};
}
