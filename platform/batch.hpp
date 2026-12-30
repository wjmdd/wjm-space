#pragma once
#include "interface.hpp"

namespace direct {
// A draw list crosses the V8 boundary once per pass. Each resource is
// retained by the JS side until playback completes, and checked before use.
// Words are offsets and indices only. Native pointers never enter JS memory.
struct DrawStream {
    const uint32_t* cursor;
    size_t left;
    std::vector<Opaque*> table;

    explicit DrawStream(const CallbackInfo& args) {
        if(!args[2].IsTypedArray()||args[2].As<Napi::TypedArray>().TypedArrayType()!=napi_uint32_array||!args[4].IsArray())
            throw std::runtime_error("Malformed command stream");
        const auto words=args[2].As<Napi::Uint32Array>();
        left=uint(args[3]);cursor=words.Data();
        if(left>words.ElementLength())throw std::runtime_error("Truncated command stream");
        auto refs=args[4].As<Array>();
        const auto n=refs.Length();
        if(n>left+1)throw std::runtime_error("Invalid draw references");
        table.resize(n);
        if(known(args[6])){
            if(!args[6].IsTypedArray()||args[6].As<Napi::TypedArray>().TypedArrayType()!=napi_uint32_array)
                throw std::runtime_error("Wrong draw ID type");
            const auto ids=args[6].As<Napi::Uint32Array>();
            if(n>ids.ElementLength())throw std::runtime_error("Truncated draw IDs");
            for(uint32_t i=1;i<n;++i)table[i]=streamResource(ids.Data()[i]);
        }else for(uint32_t i=1;i<n;++i)table[i]=opaque(refs.Get(i));
    }
    const uint32_t* take(size_t n){
        if(n>left)throw std::runtime_error("Truncated draw command");
        auto* data=cursor;cursor+=n;left-=n;return data;
    }
    template<class T>const T& read(uint32_t id)const{
        if(id<table.size()){
            auto* it=dynamic_cast<Wrapped<T>*>(table[id]);
            if(it)return it->ref;
        }
        throw std::runtime_error("Invalid resource in draw list");
    }
    static uint64_t bytes(uint32_t size){return size==UINT32_MAX?kWholeSize:size;}
    template<class Pass>void replay(Pass& pass){
        while(left){
            const uint32_t op=*take(1);
            switch(op){
            case 50:pass.SetPipeline(read<RenderPipeline>(*take(1)));break;
            case 51:{
                auto* a=take(3);auto* offsets=take(a[2]);
                if(a[1])pass.SetBindGroup(a[0],read<BindGroup>(a[1]),a[2],offsets);
                else pass.SetBindGroup(a[0],nullptr);
                break;
            }
            case 52:{
                auto* a=take(4);
                if(a[1])pass.SetVertexBuffer(a[0],read<Buffer>(a[1]),a[2],bytes(a[3]));
                else pass.SetVertexBuffer(a[0],nullptr);
                break;
            }
            case 53:{
                auto* a=take(4);
                pass.SetIndexBuffer(read<Buffer>(a[0]),a[1]==32?IndexFormat::Uint32:IndexFormat::Uint16,a[2],bytes(a[3]));
                break;
            }
            case 54:{auto* a=take(4);pass.Draw(a[0],a[1],a[2],a[3]);break;}
            case 55:{auto* a=take(5);pass.DrawIndexed(a[0],a[1],a[2],static_cast<int32_t>(a[3]),a[4]);break;}
            case 56:{auto* a=take(2);pass.DrawIndirect(read<Buffer>(a[0]),a[1]);break;}
            case 57:{auto* a=take(2);pass.DrawIndexedIndirect(read<Buffer>(a[0]),a[1]);break;}
            default:throw std::runtime_error("Unknown draw packet");
            }
        }
    }
};
inline Value computeStream(const CallbackInfo& args){
    DrawStream s(args);
    auto& pass=handle<ComputePassEncoder>(args[1]);
    while(s.left){
        const uint32_t op=*s.take(1);
        switch(op){
        case 70:pass.SetPipeline(s.read<ComputePipeline>(*s.take(1)));break;
        case 71:{
            const auto* a=s.take(3);
            if(a[2]>256)throw std::runtime_error("Invalid compute offsets");
            const auto* offsets=s.take(a[2]);
            if(a[1])pass.SetBindGroup(a[0],s.read<BindGroup>(a[1]),a[2],offsets);
            else pass.SetBindGroup(a[0],nullptr);
            break;
        }
        case 72:{const auto* a=s.take(3);pass.DispatchWorkgroups(a[0],a[1],a[2]);break;}
        case 73:{const auto* a=s.take(2);pass.DispatchWorkgroupsIndirect(s.read<Buffer>(a[0]),a[1]);break;}
        default:throw std::runtime_error("Unknown compute packet");
        }
    }
    if(boolean(args[5]))pass.End();
    return ok(args.Env());
}
inline Value drawStream(const CallbackInfo& args){
    DrawStream stream(args);
    auto* p=dynamic_cast<Wrapped<RenderPassEncoder>*>(opaque(args[1]));
    if(p){
        stream.replay(p->ref);
        if(boolean(args[5]))p->ref.End();
    }else stream.replay(handle<RenderBundleEncoder>(args[1]));
    return ok(args.Env());
}
}
