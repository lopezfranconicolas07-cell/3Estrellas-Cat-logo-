/* 3E image delivery: responsive WebP for Postimages + graceful origin fallback. */
(function () {
 "use strict";
 const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 function isPostimages(raw){try{const host=new URL(raw,location.href).hostname.toLowerCase();return host==="postimg.cc"||host.endsWith(".postimg.cc")||host==="postimg.org"||host.endsWith(".postimg.org");}catch(_){return false;}}
 function imageUrl(raw,width,quality){
  const source=String(raw||"").trim();if(!source||!isPostimages(source))return source;
  try{const original=new URL(source,location.href),proxy=new URL("https://images.weserv.nl/");proxy.searchParams.set("url",original.host+original.pathname+original.search);proxy.searchParams.set("w",String(Math.max(240,Math.min(1600,Number(width)||720))));proxy.searchParams.set("q",String(Math.max(65,Math.min(90,Number(quality)||80))));proxy.searchParams.set("output","webp");proxy.searchParams.set("maxage","1y");return proxy.href;}catch(_){return source;}
 }
 window.threeeImageUrl=imageUrl;
 window.threeeImageMarkup=function(raw,alt,options){
  const opts=options||{},source=String(raw||"").trim();if(!source)return "";
  const width=Number(opts.width)||720,quality=Number(opts.quality)||80,primary=imageUrl(source,width,quality),optimized=primary!==source;
  const responsive=opts.responsive!==false&&optimized,widths=width<=480?[320,640]:[480,960];
  const srcset=responsive?' srcset="'+widths.map(w=>esc(imageUrl(source,w,quality))+" "+w+"w").join(", ")+'"':"";
  const loading=opts.priority?"eager":"lazy",priority=opts.priority?' fetchpriority="high"':"";
  const sizes=opts.sizes||(width<=480?"(max-width: 700px) 48vw, 245px":"100vw");
  return "<img"+(opts.id?' id="'+esc(opts.id)+'"':"")+(opts.className?' class="'+esc(opts.className)+'"':"")+
   ' src="'+esc(primary)+'"'+srcset+' data-threee-original-src="'+esc(source)+'"'+(optimized?' data-threee-optimized="1"':"")+
   ' alt="'+esc(alt||"")+'" loading="'+loading+'"'+priority+' decoding="async" sizes="'+esc(sizes)+'"'+
   (opts.widthAttr?' width="'+Number(opts.widthAttr)+'"':"")+(opts.heightAttr?' height="'+Number(opts.heightAttr)+'"':"")+">";
 };
})();
