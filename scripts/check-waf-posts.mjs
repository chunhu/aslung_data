import {checkWafPosts} from '../lib/waf-posts-check.mjs';
console.log(await checkWafPosts(process.argv[2]||'http://waf:8080'));
