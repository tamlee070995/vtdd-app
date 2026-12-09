const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const cache=new Map();
module.exports=function load(file){
  file=path.resolve(file);if(cache.has(file))return cache.get(file).exports;
  const box={exports:{}};cache.set(file,box);
  new Function('require','module','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(name=>name==='server-only'?{}:name.startsWith('@/')?(name.endsWith('.cjs')?require(path.resolve(name.slice(2))):load(name.slice(2)+'.ts')):name.startsWith('.')?load(path.resolve(path.dirname(file),name+'.ts')):require(name),box,box.exports);
  return box.exports;
};
