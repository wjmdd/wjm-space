// The game's V8 script host owns high-level simulation and scene generation.
// All GPU commands are submitted by this native D3D12 module.
#include "device.hpp"
#include "resources.hpp"
#include "pipelines.hpp"
#include "commands.hpp"
#include "batch.hpp"
#include "forecast.hpp"
#include "grove.hpp"
#include "window.hpp"
#include "present.hpp"
namespace direct {
Value graphics(const CallbackInfo& info){
    return safe(info,[&]()->Value{
        const auto env=info.Env();
        auto& d=driver();++d.calls;
        unsigned op=uint(info[0]);
        if(!d.work.empty()&&((op>=24&&op<=28)||op==31||op==32||op==34||op==36))d.kick();
        if(op==81){d.kick();d.batch=boolean(info[1]);return ok(env);}
        if(op>=10&&op<20)return allocate(info,op);
        if(op>=20&&op<=22)return makePipeline(info,op);
        if(op>=23&&op<=37)return transfer(info,op);
        if(op>=40&&op<=49)return encode(info,op);
        if(op>=50&&op<=75)return execute(info,op);
        if(op==80)return drawStream(info);
        if(op==82)return computeStream(info);
        if(op==83){
            auto* resource=opaque(info[1]);
            if(!resource)throw std::runtime_error("Expected GPU stream resource");
            return Number::New(env,resource->streamKey());
        }
        switch(op){
        case 0:d.init(utf(info[1]));return d.describe(env,false);
        case 1:d.create(Obj(info[1]));return d.describe(env,true);
        case 2:return d.poll(env);
        case 3:return d.stats(env);
        case 4:d.close();return ok(env);
        default:throw std::runtime_error("Invalid GPU operation "+std::to_string(op));
        }
    });
}
Object init(Env env,Object exports) {
    exports.Set("gpu",Napi::Function::New(env,graphics,"gpu"));
    exports.Set("composeGrove",Napi::Function::New(env,composeGrove,"composeGrove"));
    exports.Set("mixForecast",Napi::Function::New(env,mixForecast,"mixForecast"));
    exports.Set("desktop",Napi::Function::New(env,desktop,"desktop"));
    exports.Set("screen",Napi::Function::New(env,screen,"screen"));
    return exports;
}
}
static Napi::Object init(Napi::Env env,Napi::Object exports){return direct::init(env,exports);}
NODE_API_MODULE(wjm,init)
