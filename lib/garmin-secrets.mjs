import {randomBytes,createCipheriv,createDecipheriv,createHash} from 'node:crypto';
import {mkdirSync,openSync,closeSync,readFileSync,writeFileSync,linkSync,unlinkSync,chmodSync,constants} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
export function garminKeyPath(){return join(dirname(resolve(process.env.DATABASE_PATH||'data/aslung.sqlite')),'garmin-encryption.key')}
export function garminMasterKey(path=garminKeyPath()){
 mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const read=()=>{const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const value=readFileSync(fd);if(value.length!==32)throw Error('Invalid Garmin encryption key');return value}finally{closeSync(fd)}};
 try{return read()}catch(e){if(e.code!=='ENOENT')throw e}
 const temp=path+'.'+randomBytes(12).toString('hex')+'.tmp',key=randomBytes(32);
 writeFileSync(temp,key,{flag:'wx',mode:0o600});
 try{try{linkSync(temp,path)}catch(e){if(e.code!=='EEXIST')throw e}}finally{unlinkSync(temp)}
 return read();
}
export function encryptGarminSecret(secret,id,key=garminMasterKey()){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(id));
 return ['v1',iv.toString('base64url'),Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]).toString('base64url'),cipher.getAuthTag().toString('base64url')].join('.');
}
export function decryptGarminSecret(value,id,key=garminMasterKey()){
 const [version,iv,data,tag]=value.split('.');if(version!=='v1')throw Error('Invalid credential');
 const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64url'));decipher.setAAD(Buffer.from(id));decipher.setAuthTag(Buffer.from(tag,'base64url'));return Buffer.concat([decipher.update(Buffer.from(data,'base64url')),decipher.final()]).toString('utf8');
}
export function garminKeyFingerprint(value){return createHash('sha256').update(value).digest('hex')}
// Database-only backups need this companion file to decrypt saved API keys.
export function backupGarminKey(databaseBackup,{path=garminKeyPath()}={}){
 let fd;try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW)}catch(e){if(e.code==='ENOENT')return null;throw e}
 try{const key=readFileSync(fd);if(key.length!==32)throw Error('Invalid Garmin encryption key');const target=databaseBackup+'.garmin-key';writeFileSync(target,key,{flag:'wx',mode:0o600});return target}finally{closeSync(fd)}
}
