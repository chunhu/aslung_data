import {checkWafArticleAssets} from '../lib/waf-article-assets-check.mjs';
console.log(await checkWafArticleAssets(process.argv[2]||'http://waf:8080',process.argv[3]));
