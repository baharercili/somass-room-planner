/* The configured SOFA model stays in memory; room records contain choices only. */
(function(global){
  'use strict';
  const active=new Map();
  const waitForService=()=>global.SomassSofaRoomService?Promise.resolve(global.SomassSofaRoomService):new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{global.removeEventListener('somass-sofa-service-ready',ready);reject(Error('Koltuk bağlantısı açılamadı. Sayfayı yenileyip tekrar deneyin.'));},30000);
    function ready(){clearTimeout(timeout);resolve(global.SomassSofaRoomService);}
    global.addEventListener('somass-sofa-service-ready',ready,{once:true});
  });
  function disposeObject(root,geometry=true){
    const materials=new Set(),textures=new Set(),geometries=new Set();
    root.traverse(object=>{
      if(geometry&&object.geometry)geometries.add(object.geometry);
      for(const material of Array.isArray(object.material)?object.material:[object.material])if(material){
        materials.add(material);for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
      }
    });
    geometries.forEach(value=>value.dispose());materials.forEach(value=>value.dispose());textures.forEach(value=>value.dispose());
  }
  function validateGLB(buffer){
    if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<28||buffer.byteLength>128*1024*1024)throw Error('Koltuk modeli okunamadı.');
    const view=new DataView(buffer),length=view.getUint32(12,true);
    if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==buffer.byteLength||view.getUint32(16,true)!==0x4e4f534a||length>buffer.byteLength-20)throw Error('Koltuk modeli okunamadı.');
    const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
    for(const resource of [...(json.buffers||[]),...(json.images||[])])if(resource.uri&&!/^data:/i.test(resource.uri))throw Error('Koltuk malzemeleri modelin içinde bulunamadı.');
    return buffer;
  }
  function parseGLB(buffer){
    return new Promise((resolve,reject)=>{
      if(!global.SomassSofaGLTFLoader)return reject(Error('Koltuk görüntüleyicisi yüklenemedi.'));
      new global.SomassSofaGLTFLoader().parse(validateGLB(buffer),'',gltf=>resolve(gltf.scene),()=>reject(Error('Koltuk modeli görüntülenemedi.')));
    });
  }
  function createProduct(T,product,item,context){
    const group=new T.Group();let disposed=false,generation=0,model=null;
    const placeholder=new T.Mesh(new T.BoxGeometry(product.w,Math.max(15,product.h),product.d),new T.MeshBasicMaterial({color:0x718675,wireframe:true,transparent:true,opacity:.25}));
    placeholder.position.set(product.w/2,product.h/2,product.d/2);placeholder.name='Koltuk hazırlanıyor';group.add(placeholder);
    const notify=(status,message)=>global.dispatchEvent(new CustomEvent('somass-room-sofa-model',{detail:{key:item.key,status,message}}));
    async function load(retry=false){
      const current=++generation;notify('loading','Koltuk modeli hazırlanıyor…');
      try{
        const service=await waitForService();
        const result=await service.request(product.sofaConfiguration,{refresh:retry});
        if(disposed||current!==generation)return;
        const root=await parseGLB(result.buffer);
        if(disposed||current!==generation){disposeObject(root);return;}
        root.scale.multiplyScalar(100);root.rotation.y+=Math.PI;root.updateMatrixWorld(true);
        const box=new T.Box3().setFromObject(root),size=box.getSize(new T.Vector3());
        if(![size.x,size.y,size.z].every(value=>Number.isFinite(value)&&value>0)){disposeObject(root);throw Error('Koltuk ölçüleri doğrulanamadı.');}
        const expected=[product.w,product.h,product.d],actual=[size.x,size.y,size.z];
        if(actual.some((value,index)=>Math.abs(value-expected[index])>Math.max(5,expected[index]*.05))){disposeObject(root);throw Error('Koltuk ölçüsü oda kaydıyla uyuşmuyor. Koltuğu yeniden yerleştirin.');}
        root.position.sub(box.min);root.updateMatrixWorld(true);
        root.traverse(object=>{if(object.isMesh){object.userData.itemKey=item.key;object.castShadow=true;object.receiveShadow=true;}});
        if(model){group.remove(model);disposeObject(model);}model=root;group.add(root);placeholder.visible=false;
        group.userData.sofaLoaded=true;group.userData.sofaDimensionsCm={width:size.x,depth:size.z,height:size.y};
        group.userData.sofaError=null;notify('ready','Koltuk odada görüntüleniyor.');context.onReady?.();
      }catch(error){
        if(disposed||current!==generation)return;
        console.warn('SO-MASS sofa model:',error);group.userData.sofaError=/koltuk|Koltuk|ölçü|bağlant/i.test(error.message||'')?String(error.message):'Koltuk modeli yüklenemedi. Yeniden deneyebilirsin.';
        notify('error',group.userData.sofaError);context.onReady?.();
      }
    }
    group.userData.materialReady=load();
    group.userData.disposeProduct=()=>{
      disposed=true;generation++;if(active.get(item.key)?.group===group)active.delete(item.key);notify('removed','');
      disposeObject(group,false);
    };
    group.userData.cancelSofaLoad=()=>{disposed=true;generation++;};
    active.set(item.key,{group,retry:()=>{group.userData.materialReady=load(true);return group.userData.materialReady;}});
    return group;
  }
  global.SomassSofaRoomModels={canHandle:product=>product?.isConfiguredSofa===true,createProduct,retry:key=>active.get(key)?.retry(),validateGLB};
})(window);
