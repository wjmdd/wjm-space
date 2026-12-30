#pragma once
#include "pipelines.hpp"
namespace direct {
inline Value encode(const CallbackInfo& a,unsigned op) {
    Env env=a.Env();auto& cmd=handle<CommandEncoder>(a[1]);StableStrings names;
    switch(op){
    case 40:
    case 41:{
        Obj desc(a[2]);PassTimestampWrites timestamps;
        const auto stamp=desc.sub("timestampWrites");
        if(stamp.valid()){
            timestamps.querySet=handle<QuerySet>(stamp["querySet"]);
            timestamps.beginningOfPassWriteIndex=stamp.u("beginningOfPassWriteIndex",kQuerySetIndexUndefined);
            timestamps.endOfPassWriteIndex=stamp.u("endOfPassWriteIndex",kQuerySetIndexUndefined);
        }
        if(op==41){
            ComputePassDescriptor compute;compute.label=names.field(desc);
            if(stamp.valid())compute.timestampWrites=&timestamps;
            return wrap(env,cmd.BeginComputePass(&compute));
        }
        RenderPassDescriptor pass;pass.label=names.field(desc);
        if(stamp.valid())pass.timestampWrites=&timestamps;
        auto colors=desc.sub("colorAttachments");
        std::vector<RenderPassColorAttachment> targets(colors.length());
        for(uint32_t i=0;i<targets.size();++i){
            Obj item(colors.at(i));if(!item.valid())continue;
            auto& t=targets[i];t.view=handle<TextureView>(item["view"]);
            t.depthSlice=item.u("depthSlice",kDepthSliceUndefined);t.resolveTarget=optional<TextureView>(item["resolveTarget"]);
            t.loadOp=item.get<LoadOp>("loadOp");t.storeOp=item.get<StoreOp>("storeOp");
            t.clearValue=color(item.sub("clearValue"));
        }
        pass.colorAttachmentCount=targets.size();pass.colorAttachments=targets.data();
        pass.occlusionQuerySet=optional<QuerySet>(desc["occlusionQuerySet"]);
        RenderPassDepthStencilAttachment depth;
        if(auto z=desc.sub("depthStencilAttachment");z.valid()){
            depth.view=handle<TextureView>(z["view"]);
            depth.depthLoadOp=z.get<LoadOp>("depthLoadOp");depth.depthStoreOp=z.get<StoreOp>("depthStoreOp");
            if(z.present("depthClearValue"))depth.depthClearValue=float(z.number("depthClearValue"));
            depth.depthReadOnly=z.flag("depthReadOnly");
            depth.stencilLoadOp=z.get<LoadOp>("stencilLoadOp");depth.stencilStoreOp=z.get<StoreOp>("stencilStoreOp");
            depth.stencilClearValue=z.u("stencilClearValue");depth.stencilReadOnly=z.flag("stencilReadOnly");
            pass.depthStencilAttachment=&depth;
        }
        return wrap(env,cmd.BeginRenderPass(&pass));
    }
    case 42:{CommandBufferDescriptor desc;desc.label=names.field(Obj(a[2]));return wrap(env,cmd.Finish(&desc));}
    case 43:cmd.CopyBufferToBuffer(handle<Buffer>(a[2]),bigint(a[3]),handle<Buffer>(a[4]),bigint(a[5]),bigint(a[6]));break;
    case 44:{auto src=texCopy(Obj(a[2]));auto dst=bufCopy(Obj(a[3]));auto size=extent(Obj(a[4]));cmd.CopyTextureToBuffer(&src,&dst,&size);break;}
    case 45:{auto src=bufCopy(Obj(a[2]));auto dst=texCopy(Obj(a[3]));auto size=extent(Obj(a[4]));cmd.CopyBufferToTexture(&src,&dst,&size);break;}
    case 46:{auto src=texCopy(Obj(a[2]));auto dst=texCopy(Obj(a[3]));auto size=extent(Obj(a[4]));cmd.CopyTextureToTexture(&src,&dst,&size);break;}
    case 47:cmd.ClearBuffer(handle<Buffer>(a[2]),bigint(a[3]),bigint(a[4],kWholeSize));break;
    case 48:cmd.ResolveQuerySet(handle<QuerySet>(a[2]),uint(a[3]),uint(a[4]),handle<Buffer>(a[5]),bigint(a[6]));break;
    case 49:cmd.WriteTimestamp(handle<QuerySet>(a[2]),uint(a[3]));break;
    default:throw std::runtime_error("Unknown encoder command");
    }
    return ok(env);
}
template<class Encoder>inline void setResources(const CallbackInfo& args,Encoder& pass){
    auto group=optional<BindGroup>(args[3]);
    if(!known(args[4])){pass.SetBindGroup(uint(args[2]),group);return;}
    Obj offsets(args[4]);const uint32_t first=uint(args[5]);
    const uint32_t count=uint(args[6],offsets.length()-first);
    if(count>256||first>offsets.length()||count>offsets.length()-first)throw std::runtime_error("Invalid dynamic offset count");
    std::array<uint32_t,256> data;
    for(uint32_t i=0;i<count;++i)data[i]=uint(offsets.at(i+first));
    pass.SetBindGroup(uint(args[2]),group,count,data.data());
}
template<class Encoder>inline Value draw(const CallbackInfo& a,unsigned op,Encoder& pass) {
    auto env=a.Env();
    switch(op){
    case 50:pass.SetPipeline(handle<RenderPipeline>(a[2]));break;
    case 51:setResources(a,pass);break;
    case 52:pass.SetVertexBuffer(uint(a[2]),optional<Buffer>(a[3]),bigint(a[4]),bigint(a[5],kWholeSize));break;
    case 53:pass.SetIndexBuffer(handle<Buffer>(a[2]),parse<IndexFormat>(utf(a[3])),bigint(a[4]),bigint(a[5],kWholeSize));break;
    case 54:pass.Draw(uint(a[2]),uint(a[3],1),uint(a[4]),uint(a[5]));break;
    case 55:pass.DrawIndexed(uint(a[2]),uint(a[3],1),uint(a[4]),int32_t(numeric(a[5])),uint(a[6]));break;
    case 56:pass.DrawIndirect(handle<Buffer>(a[2]),bigint(a[3]));break;
    case 57:pass.DrawIndexedIndirect(handle<Buffer>(a[2]),bigint(a[3]));break;
    case 58:pass.PushDebugGroup(utf(a[2]).c_str());break;
    case 59:pass.PopDebugGroup();break;
    default:throw std::runtime_error("Unknown draw command");
    }
    return ok(env);
}
inline Value execute(const CallbackInfo& a,unsigned op){
    auto env=a.Env();
    if(op<60){
        auto* resource=opaque(a[1]);
        if(auto* p=dynamic_cast<Wrapped<RenderPassEncoder>*>(resource))return draw(a,op,p->ref);
        return draw(a,op,handle<RenderBundleEncoder>(a[1]));
    }
    if(op==69){
        StableStrings names;RenderBundleDescriptor desc;desc.label=names.field(Obj(a[2]));
        return wrap(env,handle<RenderBundleEncoder>(a[1]).Finish(&desc));
    }
    if(op<=68){
        auto& pass=handle<RenderPassEncoder>(a[1]);
        switch(op){
        case 60:pass.End();break;
        case 61:pass.SetViewport(float(numeric(a[2])),float(numeric(a[3])),float(numeric(a[4])),float(numeric(a[5])),float(numeric(a[6])),float(numeric(a[7],1)));break;
        case 62:pass.SetScissorRect(uint(a[2]),uint(a[3]),uint(a[4]),uint(a[5]));break;
        case 63:pass.SetStencilReference(uint(a[2]));break;
        case 64:{auto value=color(Obj(a[2]));pass.SetBlendConstant(&value);break;}
        case 65:pass.BeginOcclusionQuery(uint(a[2]));break;
        case 66:pass.EndOcclusionQuery();break;
        case 67:{
            if(a[2].IsTypedArray()){
                if(a[2].As<Napi::TypedArray>().TypedArrayType()!=napi_uint32_array)
                    throw std::runtime_error("Wrong bundle ID type");
                const auto ids=a[2].As<Napi::Uint32Array>();
                const auto n=uint(a[3]);
                if(n>ids.ElementLength()||!a[4].IsArray()||n!=a[4].As<Array>().Length())
                    throw std::runtime_error("Wrong bundle count");
                std::vector<RenderBundle> bundles;bundles.reserve(n);
                for(uint32_t i=0;i<n;++i){
                    auto* r=dynamic_cast<Wrapped<RenderBundle>*>(streamResource(ids.Data()[i]));
                    if(!r)throw std::runtime_error("Invalid render bundle ID");
                    bundles.push_back(r->ref);
                }
                pass.ExecuteBundles(n,bundles.data());
            }else{
                auto bundles=handles<RenderBundle>(Obj(a[2]));pass.ExecuteBundles(bundles.size(),bundles.data());
            }
            break;
        }
        case 68:pass.WriteTimestamp(handle<QuerySet>(a[2]),uint(a[3]));break;
        }
        return ok(env);
    }
    auto& compute=handle<ComputePassEncoder>(a[1]);
    switch(op){
    case 70:compute.SetPipeline(handle<ComputePipeline>(a[2]));break;
    case 71:setResources(a,compute);break;
    case 72:compute.DispatchWorkgroups(uint(a[2]),uint(a[3],1),uint(a[4],1));break;
    case 73:compute.DispatchWorkgroupsIndirect(handle<Buffer>(a[2]),bigint(a[3]));break;
    case 74:compute.End();break;
    case 75:compute.WriteTimestamp(handle<QuerySet>(a[2]),uint(a[3]));break;
    default:throw std::runtime_error("Unknown compute command");
    }
    return ok(env);
}
}
