#pragma once
#include <windows.h>
#include <dawn/native/D3D12Backend.h>
#include <dawn/native/DawnNative.h>
#include <dawn/webgpu_cpp.h>
#include <napi.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <filesystem>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

namespace direct {
using namespace wgpu;
using Napi::Env;
using Napi::Value;
using Napi::Object;
using Napi::Array;
using Napi::CallbackInfo;
using Napi::HandleScope;
using Napi::Promise;
using Napi::String;
using Napi::Number;
inline std::string normalize(std::string text){
    size_t pos=0;
    for(auto c:text)if(c!='-'&&c!='_')text[pos++]=char(c>='A'&&c<='Z'?c+32:c);
    text.resize(pos);return text;
}
template<class T>T parse(const std::string& v);
inline bool known(Value v){return !v.IsEmpty()&&!v.IsNull()&&!v.IsUndefined();}
inline std::string utf(Value v){return known(v)?v.ToString().Utf8Value():std::string{};}
inline std::string utf(StringView v){return v.data?std::string(v.data,v.length==WGPU_STRLEN?strlen(v.data):v.length):std::string{};}
inline double numeric(Value v,double fallback=0){return known(v)?v.ToNumber().DoubleValue():fallback;}
inline uint32_t uint(Value v,uint32_t fallback=0){return known(v)?v.ToNumber().Uint32Value():fallback;}
inline uint64_t bigint(Value v,uint64_t fallback=0){return known(v)?uint64_t(v.ToNumber().Int64Value()):fallback;}
inline bool boolean(Value v){return known(v)&&v.ToBoolean().Value();}
struct Obj {
    Object data;
    Obj(Value v):data(known(v)&&v.IsObject()?v.As<Object>():Object()){}
    bool valid()const{return !data.IsEmpty();}
    Value operator[](const char* name)const{return valid()?data.Get(name):Value();}
    Value at(uint32_t i)const{return valid()?data.Get(i):Value();}
    Obj sub(const char* name)const{return Obj((*this)[name]);}
    bool present(const char* name)const{return known((*this)[name]);}
    double number(const char* name,double d=0)const{return numeric((*this)[name],d);}
    uint32_t u(const char* name,uint32_t d=0)const{return uint((*this)[name],d);}
    uint64_t size(const char* name,uint64_t d=0)const{return bigint((*this)[name],d);}
    bool flag(const char* name)const{return boolean((*this)[name]);}
    std::string text(const char* name)const{return utf((*this)[name]);}
    template<class T>T get(const char* name,T d=T{})const{
        auto val=(*this)[name];return known(val)?parse<T>(utf(val)):d;
    }
    uint32_t length()const{return valid()?u("length"):0;}
    bool list()const{return valid()&&(data.IsArray()||data.IsTypedArray());}
};
#include "enum-bridge.inl"

struct StableStrings {
    std::deque<std::string> strings;
    StringView keep(std::string s){const auto& v=strings.emplace_back(std::move(s));return StringView(v.data(),v.size());}
    StringView field(Obj o,const char* name="label"){
        if(auto value=o[name];known(value))return keep(utf(value));
        return {};
    }
};
// Numeric keys allow long-lived stream resources to cross the JS/native
// boundary in one typed array. The registry does not own the resources.
// JS keeps their original External objects live through each synchronous
// call. A finalizer removes a key, and the counter never reuses an old ID.
struct Opaque;
struct ResourceKeys {
    uint32_t next=1;
    std::unordered_map<uint32_t,Opaque*> live;
};
inline const std::shared_ptr<ResourceKeys>& streamKeys(){
    static thread_local const auto table=std::make_shared<ResourceKeys>();
    return table;
}
struct Opaque {
    std::shared_ptr<ResourceKeys> keys;
    uint32_t key=0;
    uint32_t streamKey(){
        if(!key){
            keys=streamKeys();
            if(!keys->next)throw std::runtime_error("GPU stream IDs exhausted");
            key=keys->next++;
            keys->live.emplace(key,this);
        }
        return key;
    }
    virtual ~Opaque(){if(key)keys->live.erase(key);}
};
inline Opaque* streamResource(uint32_t id){
    const auto& live=streamKeys()->live;
    const auto found=live.find(id);
    if(found==live.end())throw std::runtime_error("Expired GPU stream ID");
    return found->second;
}
template<class T>struct Wrapped:Opaque {
    T ref;
    explicit Wrapped(T v):ref(std::move(v)){}
};
template<class T>Value wrap(Env env,T value){
    if(!value)throw std::runtime_error(std::string("Failed to allocate ")+typeid(T).name());
    return Napi::External<Opaque>::New(env,new Wrapped<T>(std::move(value)),[](Env,Opaque* ptr){delete ptr;});
}
inline Opaque* opaque(Value v){
    if(v.IsObject())v=v.As<Object>().Get("_native");
    return v.IsExternal()?v.As<Napi::External<Opaque>>().Data():nullptr;
}
template<class T>T& handle(Value v){
    auto* ptr=dynamic_cast<Wrapped<T>*>(opaque(v));
    if(!ptr)throw std::runtime_error(std::string("Expected native resource ")+typeid(T).name());
    return ptr->ref;
}
template<class T>T optional(Value v){
    return known(v)&&!v.IsString()?handle<T>(v):T{};
}
template<class T>std::vector<T> handles(Obj items){
    std::vector<T> values(items.length());
    for(uint32_t i=0;i<values.size();++i)values[i]=optional<T>(items.at(i));
    return values;
}
struct Bytes {
    uint8_t* ptr=nullptr;size_t size=0;
    explicit Bytes(Value v){
        if(v.IsTypedArray()){
            auto a=v.As<Napi::TypedArray>();
            size=a.ByteLength();ptr=static_cast<uint8_t*>(a.ArrayBuffer().Data())+a.ByteOffset();
        }else if(v.IsArrayBuffer()){
            auto a=v.As<Napi::ArrayBuffer>();size=a.ByteLength();ptr=static_cast<uint8_t*>(a.Data());
        }else if(v.IsDataView()){
            auto a=v.As<Napi::DataView>();size=a.ByteLength();ptr=static_cast<uint8_t*>(a.Data());
        }else throw std::runtime_error("Expected a binary buffer");
    }
    const void* range(uint64_t off,uint64_t n){
        if(off>size||n>size-off)throw std::runtime_error("Write exceeds buffer bounds");
        return ptr+off;
    }
};
inline Extent3D extent(Obj obj){
    Extent3D out{};
    if(obj.list()){
        out.width=uint(obj.at(0));out.height=uint(obj.at(1),1);out.depthOrArrayLayers=uint(obj.at(2),1);
    }else{
        out.width=obj.u("width");out.height=obj.u("height",1);out.depthOrArrayLayers=obj.u("depthOrArrayLayers",1);
    }
    return out;
}
inline Origin3D origin(Obj obj){
    if(obj.list())return {uint(obj.at(0)),uint(obj.at(1)),uint(obj.at(2))};
    return {obj.u("x"),obj.u("y"),obj.u("z")};
}
inline Color color(Obj obj){
    if(obj.list())return {numeric(obj.at(0)),numeric(obj.at(1)),numeric(obj.at(2)),numeric(obj.at(3))};
    return {obj.number("r"),obj.number("g"),obj.number("b"),obj.number("a")};
}
inline TexelCopyTextureInfo texCopy(Obj obj){
    TexelCopyTextureInfo d{};
    d.texture=handle<Texture>(obj["texture"]);d.mipLevel=obj.u("mipLevel");
    d.origin=origin(obj.sub("origin"));d.aspect=obj.get("aspect",TextureAspect::All);return d;
}
inline TexelCopyBufferLayout copyLayout(Obj obj){
    TexelCopyBufferLayout d{};d.offset=obj.size("offset");d.bytesPerRow=obj.u("bytesPerRow",kCopyStrideUndefined);
    d.rowsPerImage=obj.u("rowsPerImage",kCopyStrideUndefined);return d;
}
inline TexelCopyBufferInfo bufCopy(Obj obj){
    TexelCopyBufferInfo d{};d.layout=copyLayout(obj);d.buffer=handle<Buffer>(obj["buffer"]);return d;
}
inline std::vector<TextureFormat> formats(Obj obj){
    std::vector<TextureFormat> out(obj.length(),TextureFormat::Undefined);
    for(uint32_t i=0;i<out.size();++i)if(auto item=obj.at(i);known(item))out[i]=parse<TextureFormat>(utf(item));
    return out;
}
inline Value ok(Env env){return env.Undefined();}
template<class F>Value safe(const CallbackInfo& info,F run) {
    try{return run();}
    catch(const Napi::Error& e){e.ThrowAsJavaScriptException();}
    catch(const std::exception& e){Napi::Error::New(info.Env(),e.what()).ThrowAsJavaScriptException();}
    return info.Env().Undefined();
}
}
