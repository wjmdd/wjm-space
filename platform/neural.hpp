#pragma once
#include "interop.hpp"
#include <nvsdk_ngx.h>

namespace direct {
// Experimental NGX feature 18. Streamline already owns the NGX session and
// device. Never re-initialize it, unload it, or patch its feature modules.
struct Neural {
    decltype(&NVSDK_NGX_D3D12_AllocateParameters) allocate{};
    decltype(&NVSDK_NGX_D3D12_GetCapabilityParameters) capabilities{};
    decltype(&NVSDK_NGX_D3D12_DestroyParameters) destroy{};
    decltype(&NVSDK_NGX_D3D12_ReleaseFeature) release{};
    decltype(&NVSDK_NGX_D3D12_CreateFeature) create{};
    decltype(&NVSDK_NGX_D3D12_EvaluateFeature) evaluate{};
    NVSDK_NGX_Handle* feature=nullptr;
    NVSDK_NGX_Parameter* params=nullptr;
    wjm::Image color,velocity;
    bool requested=false,available=false,history=false,shown=false;
    unsigned calls=0,starts=0;
    float strength=.65f;
    std::string status="off";
    unsigned code=0;

    void stop(){
        // Call after the queue is idle, before slShutdown.
        if(feature)release(feature);
        if(params)destroy(params);
        params=nullptr;feature=nullptr;
        history=shown=false;
        color={};velocity={};
    }
    bool fail(const char* stage,unsigned value=0){
        status=stage;code=value;history=shown=false;
        trace("NR: %s (0x%08X), original scene retained",stage,value);
        return false;
    }
    bool bind(){
        for(auto name:{L"_nvngx.dll",L"nvngx.dll"}){
            HMODULE lib=GetModuleHandleW(name);
            if(!lib)continue;
            allocate=reinterpret_cast<decltype(allocate)>(GetProcAddress(lib,"NVSDK_NGX_D3D12_AllocateParameters"));
            capabilities=reinterpret_cast<decltype(capabilities)>(GetProcAddress(lib,"NVSDK_NGX_D3D12_GetCapabilityParameters"));
            destroy=reinterpret_cast<decltype(destroy)>(GetProcAddress(lib,"NVSDK_NGX_D3D12_DestroyParameters"));
            create=reinterpret_cast<decltype(create)>(GetProcAddress(lib,"NVSDK_NGX_D3D12_CreateFeature"));
            release=reinterpret_cast<decltype(release)>(GetProcAddress(lib,"NVSDK_NGX_D3D12_ReleaseFeature"));
            evaluate=reinterpret_cast<decltype(evaluate)>(GetProcAddress(lib,"NVSDK_NGX_D3D12_EvaluateFeature"));
            if(allocate&&destroy&&create&&release&&evaluate){
                trace("NR: shared NGX D3D12 session (%s)",wjm::utf8(name).c_str());
                return true;
            }
        }
        return fail("core");
    }
    void prepare(wjm::GPU& gpu,wjm::Image& ui){
        code=0;status="off";
        if(!requested)return;
        if(!available){fail("missing");return;}
        if(!gpu.sl||gpu.description.VendorId!=0x10de){fail("device");return;}
        if(!bind())return;
        NVSDK_NGX_Parameter* caps=nullptr;
        if(capabilities&&NVSDK_NGX_SUCCEED(capabilities(&caps))&&caps){
            int supported=-1,newDriver=-1,init=0;
            auto query=caps->Get("DLSSNR.Available",&supported);
            caps->Get("DLSSNR.NeedsUpdatedDriver",&newDriver);
            caps->Get("DLSSNR.FeatureInitResult",&init);
            destroy(caps);
            trace("NR: capability query=0x%08X available=%d needsDriver=%d init=0x%08X",
                unsigned(query),supported,newDriver,unsigned(init));
            if(newDriver==1){fail("driver",unsigned(init));return;}
            if(NVSDK_NGX_SUCCEED(query)&&supported==0){fail("unsupported",unsigned(init));return;}
        }
        const unsigned w=gpu.width,h=gpu.height;
        try{
            color=gpu.tex(w,h,wjm::SDR,8,-1,false,true);
            gpu.device->CreateShaderResourceView(ui.res.Get(),nullptr,gpu.srv.at(9));
            velocity=gpu.tex(w,h,wjm::MOTION,-1,8);
        }catch(const std::exception&){fail("memory");stop();return;}
        auto r=allocate(&params);
        if(NVSDK_NGX_FAILED(r)||!params){fail("params",unsigned(r));stop();return;}
        auto& p=*params;
        p.Set("Width",w);p.Set("Height",h);
        p.Set("OutWidth",w);p.Set("OutHeight",h);
        p.Set("CreationNodeMask",1u);p.Set("VisibilityNodeMask",1u);
        p.Set("DLSSNR.Width",w);p.Set("DLSSNR.Height",h);
        p.Set("DLSSNR.ScalingRatio",1.f);p.Set("DLSSNR.Enabled",1);
        p.Set("DLSSNR.Hint.Render.Preset",1);
        gpu.start(0);
        r=create(gpu.cmd(),static_cast<NVSDK_NGX_Feature>(18),params,&feature);
        gpu.submit();gpu.flush();
        if(NVSDK_NGX_FAILED(r)||!feature){
            fail(r==NVSDK_NGX_Result_FAIL_FeatureNotSupported?"unsupported":"create",unsigned(r));
            stop();return;
        }
        ++starts;
        trace("NR: created %ux%u, runtime=%p, strength %.2f",w,h,GetModuleHandleW(L"nvngx_dlssnr.dll"),strength);
        status="ready";
    }
    bool ready()const{return feature&&(status=="ready"||status=="active");}
    bool apply(wjm::Cmd* cmd,wjm::Image& input,bool reset){
        if(!ready())return false;
        color.set(cmd,wjm::UAV);
        velocity.set(cmd,wjm::SRVREAD);
        auto& p=*params;
        p.Reset();
        p.Set("DLSSNR.Color",input.res.Get());p.Set("DLSSNR.Output",color.res.Get());
        p.Set("DLSSNR.MVec",velocity.res.Get());
        p.Set("DLSSNR.Width",input.w);p.Set("DLSSNR.Height",input.h);
        // Engine motion is current-to-previous UV. The resampled field stays
        // normalized; convert to output pixels once, here.
        p.Set("DLSSNR.MVecScaleX",float(input.w));p.Set("DLSSNR.MVecScaleY",float(input.h));
        for(const char* kind:{"Color","MVec","Output"}){
            auto key=std::string("DLSSNR.")+kind+"Subrect";
            p.Set((key+"BaseX").c_str(),0u);p.Set((key+"BaseY").c_str(),0u);
            p.Set((key+"Width").c_str(),input.w);p.Set((key+"Height").c_str(),input.h);
        }
        p.Set("DLSSNR.Enabled",1);p.Set("DLSSNR.Reset",int(reset||!history));
        p.Set("DLSSNR.Style",2);p.Set("DLSSNR.UseAutoMask",0);
        p.Set("DLSSNR.Intensity",strength);p.Set("DLSSNR.LocalToneStrength",.25f);
        p.Set("DLSSNR.LocalStructureStrength",.75f);p.Set("DLSSNR.SkinStructureStrength",-1.f);
        auto r=evaluate(cmd,feature,params,nullptr);
        if(NVSDK_NGX_FAILED(r))return fail("evaluate",unsigned(r));
        color.set(cmd,wjm::SRVREAD);
        if(!calls)trace("NR: first evaluation succeeded, %ux%u",input.w,input.h);
        ++calls;history=true;status="active";
        return true;
    }
};
}
