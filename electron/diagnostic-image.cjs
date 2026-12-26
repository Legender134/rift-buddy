const fs=require('node:fs/promises');
const {feedbackImageDimensions}=require('../services/feedback-images.mjs');
const MAX_BYTES=16*1024*1024;
function checkDimensions({width,height}){
 if(!(width>0&&height>0&&width<=8192&&height<=8192&&width*height<=16*1024*1024))
  throw Error('截图分辨率过大，请选择不超过 1600 万像素的图片');
}
function dimensions(bytes){
 if(bytes.length<30||bytes.toString('latin1',0,4)!=='RIFF'||bytes.toString('latin1',8,12)!=='WEBP')
  return feedbackImageDimensions(bytes);
 switch(bytes.toString('latin1',12,16)){
  case 'VP8X':
   if(bytes[20]&2)throw Error('请选择静态截图');
   return {width:1+bytes.readUIntLE(24,3),height:1+bytes.readUIntLE(27,3)};
  case 'VP8L': {
   if(bytes[20]!==47)break;
   const packed=bytes.readUInt32LE(21);
   return {width:1+(packed&16383),height:1+((packed>>>14)&16383)};
  }
  case 'VP8 ':
   if(bytes.readUIntLE(23,3)!==0x2a019d)break;
   return {width:bytes.readUInt16LE(26)&16383,height:bytes.readUInt16LE(28)&16383};
 }
 throw Error('无法读取 WebP 截图尺寸');
}

module.exports=async function readDiagnosticImage(filename,nativeImage){
 const file=await fs.open(filename,'r');
 let bytes;
 try{
  const stat=await file.stat();
  if(!stat.isFile()||!stat.size||stat.size>MAX_BYTES)throw Error('请选择不超过 16 MiB 的截图');
  bytes=Buffer.allocUnsafe(stat.size);
  for(let offset=0;offset<bytes.length;){
   const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);
   if(!bytesRead)throw Error('截图文件已变化，请重新选择');
   offset+=bytesRead;
  }
 }finally{await file.close();}
 // Decode only the exact bytes inspected above. Reopening a path could pick
 // up a replacement or an unchecked high-DPI sibling.
 checkDimensions(dimensions(bytes));
 const image=nativeImage.createFromBuffer(bytes);
 if(image.isEmpty())throw Error('无法读取所选截图文件');
 checkDimensions(image.getSize());
 return image;
};
