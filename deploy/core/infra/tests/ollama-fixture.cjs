const http = require('http');
// `entities`: current contract; the other fields: versions up to the first release.
const fixture = {entities:[{type:'name',value:'Jean Dupont'},{type:'email',value:'jean.dupont@example.com'}],anonymizedText:'Contact [NAME] at [EMAIL].',piiDetected:{names:['Jean Dupont'],emails:['jean.dupont@example.com'],addresses:[],phoneNumbers:[],dates:[],organizations:[],other:[]}};
http.createServer((req,res)=>{
  req.resume();
  req.on('end',()=>{
    res.writeHead(200,{'Content-Type':'application/x-ndjson'});
    res.write(JSON.stringify({model:'fixture',created_at:new Date().toISOString(),response:JSON.stringify(fixture),message:{role:'assistant',content:JSON.stringify(fixture)},done:false})+'\n');
    res.end(JSON.stringify({model:'fixture',message:{role:'assistant',content:''},done:true,prompt_eval_count:10,eval_count:10,total_duration:1000000})+'\n');
  });
}).listen(11434,'0.0.0.0');
