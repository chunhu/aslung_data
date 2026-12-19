import type {NextConfig} from "next";
import {staticCsp,documentationCsp} from './lib/csp.mjs';
const config:NextConfig={
 output:"standalone",
 poweredByHeader:false,
 experimental:{cpus:1,webpackMemoryOptimizations:true},
 // The standalone image also runs the unbundled calibration worker.
 // Keep database/S3 dependencies available to native Node.js worker imports.
 serverExternalPackages:["mysql2","@aws-sdk/client-s3","nodemailer","tldts"],
 // Full website manuals are private route assets, never public static files.
 outputFileTracingIncludes:{"/docs/*":["./docs/ASLUNG_Website_User_Manual_*"]},
 async headers(){return [
  {source:"/:path*",headers:[{key:"X-Content-Type-Options",value:"nosniff"},{key:"X-Frame-Options",value:"DENY"},{key:"Referrer-Policy",value:"same-origin"},{key:"Content-Security-Policy",value:staticCsp},{key:"Permissions-Policy",value:"geolocation=(), microphone=()"}]},
  // Static Next headers override route response headers; preserve the upload sandbox.
  {source:"/api/files",headers:[{key:"Content-Security-Policy",value:"sandbox; default-src 'none'; frame-ancestors 'self'"},{key:"Referrer-Policy",value:"no-referrer"}]},
  {source:"/api/guest-files",headers:[{key:"Referrer-Policy",value:"no-referrer"},{key:"Cache-Control",value:"private, no-store"}]},
  {source:"/file-share",headers:[{key:"Referrer-Policy",value:"no-referrer"},{key:"Cache-Control",value:"private, no-store"},{key:"X-Robots-Tag",value:"noindex, nofollow"}]},
  // Only documentation HTML may appear in the site's own documentation reader.
  {source:"/docs/:path*.html",headers:[{key:"X-Frame-Options",value:"SAMEORIGIN"},{key:"Content-Security-Policy",value:documentationCsp}]}
 ];}
};
if (process.env.NEXT_WEBPACK_MEMORY_CACHE === "1") {
 config.webpack = (webpackConfig, {dev}) => {
  if (dev) webpackConfig.cache = {type: "memory"};
  return webpackConfig;
 };
}
export default config;
