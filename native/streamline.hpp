#pragma once
#include "view.hpp"
#include "frame_modes.hpp"

namespace wjm {
constexpr const wchar_t* modes[]={L"原生",L"质量",L"均衡",L"性能",L"DLAA"};
struct Upscaler {
    sl::ViewportHandle vp{0};
    sl::FrameToken* token=nullptr;
    sl::DLSSGState state{};
    bool enabled=false,srSupported=false,fgSupported=false,reflex=false,fg=false,failed=false;
    int quality=0;
    UINT inputW=0,inputH=0,outputW=0,outputH=0;
    FrameModes choice;
    unsigned lastPresented=1, currentFG=0;
    uint64_t evaluations=0,extraFrames=0,actuallyPresented=0,fgChecks=0;
    uint64_t evaluationBudgetWarnings=0;
    unsigned badFrames=0;
    DXGI_FORMAT fgDepth=DXGI_FORMAT_R32_TYPELESS,fgUI=DXGI_FORMAT_B8G8R8A8_UNORM;
    void init(GPU& gpu){
        enabled=gpu.sl;if(!enabled)return;
        auto& ad=gpu.description;
        srSupported=supported(ad,sl::kFeatureDLSS);
        reflex=supported(ad,sl::kFeatureReflex)&&supported(ad,sl::kFeaturePCL);
        if(reflex){
            sl::ReflexOptions lowLatency{};
            lowLatency.mode=sl::ReflexMode::eLowLatency;
            lowLatency.frameLimitUs=10000;
            reflex=slCheck(slReflexSetOptions(lowLatency),"Reflex");
        }
        fgSupported=reflex&&supported(ad,sl::kFeatureDLSS_G)&&slCheck(slDLSSGGetState(vp,state,nullptr),"query FG");
        if(fgSupported){
            choice.extra=std::min(5u,state.numFramesToGenerateMax);
            choice.dynamic=state.bIsDynamicMFGSupported==sl::eTrue;
        }
        fgSupported=fgSupported&&choice.extra>=1;
        trace("Supported: SR=%d Reflex=%d FrameGeneration=%d max extra frames=%u dynamic=%d",srSupported,reflex,fgSupported,choice.extra,choice.dynamic);
    }
    void configure(int mode,UINT width,UINT height){
        outputW=inputW=width;outputH=inputH=height;
        failed=false;
        quality=srSupported?clamp(mode,0,4):0;
        if(srSupported){
            sl::DLSSOptions opt{};
            const sl::DLSSMode preset[]={sl::DLSSMode::eOff,sl::DLSSMode::eMaxQuality,sl::DLSSMode::eBalanced,sl::DLSSMode::eMaxPerformance,sl::DLSSMode::eDLAA};
            opt.mode=preset[quality];
            opt.outputWidth=width;opt.outputHeight=height;
            opt.colorBuffersHDR=sl::eTrue;opt.useAutoExposure=sl::eTrue;
            // Keep the SR network request fixed across DLAA and every
            // scaling ratio. The driver may override these application hints.
            opt.dlaaPreset=opt.qualityPreset=opt.balancedPreset=opt.performancePreset=
                opt.ultraPerformancePreset=opt.ultraQualityPreset=sl::DLSSPreset::ePresetM;
            sl::DLSSOptimalSettings settings{};
            if(quality){
                if(!slCheck(slDLSSGetOptimalSettings(opt,settings),"DLSS recommended resolution")||
                    !settings.optimalRenderWidth||!settings.optimalRenderHeight)quality=0;
                else {inputW=settings.optimalRenderWidth;inputH=settings.optimalRenderHeight;}
            }
            if(!quality)opt.mode=sl::DLSSMode::eOff;
            if(!slCheck(slDLSSSetOptions(vp,opt),"DLSS mode")){quality=0;inputW=width;inputH=height;}
        }
        trace("DLSS mode %d : %ux%u -> %ux%u, requested SR preset %s",quality,inputW,inputH,width,height,quality?"M":"off");
    }
    bool fgEnoughPixels()const{return std::min(outputW,outputH)>=state.minWidthOrHeight;}
    void setFrameGeneration(unsigned requested){
        const unsigned target=choice.normalize(requested);
        if(currentFG==target||!fgSupported)return;
        if(target&&!fgEnoughPixels())return;
        sl::DLSSGOptions opt{};
        opt.mode=!target?sl::DLSSGMode::eOff:target==FrameModes::Dynamic?sl::DLSSGMode::eDynamic:sl::DLSSGMode::eOn;
        opt.numFramesToGenerate=opt.mode==sl::DLSSGMode::eOn?target:1;
        opt.dynamicTargetFrameRate=0;
        opt.numBackBuffers=frames;
        opt.colorWidth=outputW;opt.colorHeight=outputH;
        opt.mvecDepthWidth=inputW;opt.mvecDepthHeight=inputH;
        opt.colorBufferFormat=opt.hudLessBufferFormat=SDR;
        opt.mvecBufferFormat=MOTION;opt.depthBufferFormat=fgDepth;
        opt.uiBufferFormat=fgUI;
        opt.enableUserInterfaceRecomposition=sl::eTrue;
        if(slCheck(slDLSSGSetOptions(vp,opt),"toggle FG")){
            currentFG=target;fg=target!=0;badFrames=0;
            trace("[%.3fs] Frame generation %s",runtime(),utf8(FrameModes::name(target)).c_str());
        }else if(target){
            if(fg)setFrameGeneration(0);
            fgSupported=false;
        }
    }
    void mark(sl::PCLMarker marker){
        if(reflex&&token)slCheck(slPCLSetMarker(marker,*token),"Reflex marker");
    }
    void begin(uint32_t frame){
        token=nullptr;
        if(enabled&&slCheck(slGetNewFrameToken(token,&frame),"frame token")&&reflex){
            slCheck(slReflexSleep(*token),"Reflex sleep");
            mark(sl::PCLMarker::eSimulationStart);
            mark(sl::PCLMarker::eControllerInputSample);
        }
    }
    void submit(const sl::Constants& c){
        mark(sl::PCLMarker::eSimulationEnd);mark(sl::PCLMarker::eRenderSubmitStart);
        if(token&&!slCheck(slSetConstants(c,*token,vp),"constants"))failed=true;
    }
    static sl::Resource ref(Image& img){
        return {sl::ResourceType::eTex2d,img.res.Get(),static_cast<uint32_t>(img.state)};
    }
    bool evaluate(Cmd* cmd,Image& depth,Image& motion,Image& raw,Image& result){
        if(!token||failed||(!quality&&!fg))return false;
        sl::Extent in{0,0,inputW,inputH},out{0,0,outputW,outputH};
        auto z=ref(depth),mv=ref(motion),src=ref(raw),dst=ref(result);
        const auto life=sl::ResourceLifecycle::eValidUntilPresent;
        sl::ResourceTag tags[]={
            {&z,sl::kBufferTypeDepth,life,&in},
            {&mv,sl::kBufferTypeMotionVectors,life,&in},
            {&src,sl::kBufferTypeScalingInputColor,life,&in},
            {&dst,sl::kBufferTypeScalingOutputColor,life,&out}
        };
        if(!slCheck(slSetTagForFrame(*token,vp,tags,quality?4:2,cmd),"scene resources")){failed=true;return false;}
        if(!quality)return false;
        const sl::BaseStructure* inputs[]={&vp};
        const auto resultCode=slEvaluateFeature(sl::kFeatureDLSS,*token,inputs,1,cmd);
        // Streamline 2.14.16 slEvaluateFeatureInternal checks its budget
        // after a successful evaluate. The output was written. Treating
        // this warning as a failure drops all future depth and motion tags.
        if(resultCode==sl::Result::eWarnOutOfVRAM){
            if(++evaluationBudgetWarnings==1 || evaluationBudgetWarnings%300==0)
                trace("[Streamline] DLSS evaluate completed over VRAM budget (%llu warnings)",evaluationBudgetWarnings);
        }else if(!slCheck(resultCode,"DLSS evaluate")){
            failed=true;return false;
        }
        ++evaluations;
        return true;
    }
    void tagPresentation(Cmd* cmd,Image& hudless,Image& hud){
        if(!fg||!token)return;
        sl::Extent out{0,0,outputW,outputH};
        auto scene=ref(hudless),overlay=ref(hud);
        sl::ResourceTag tags[]={
            {&scene,sl::kBufferTypeHUDLessColor,sl::ResourceLifecycle::eValidUntilPresent,&out},
            {&overlay,sl::kBufferTypeUIColorAndAlpha,sl::ResourceLifecycle::eValidUntilPresent,&out},
            {nullptr,sl::kBufferTypeBackbuffer,sl::ResourceLifecycle::eValidUntilPresent,&out}
        };
        if(!slCheck(slSetTagForFrame(*token,vp,tags,3,cmd),"presentation resources"))failed=true;
    }
    void present(GPU& gpu){
        mark(sl::PCLMarker::eRenderSubmitEnd);
        mark(sl::PCLMarker::ePresentStart);
        bool vsync=!fg&&!reflex;
        HRESULT hr=gpu.swap->Present(vsync?1:0,!vsync&&gpu.tearing?DXGI_PRESENT_ALLOW_TEARING:0);
        mark(sl::PCLMarker::ePresentEnd);
        if(FAILED(hr)){DX(gpu.device->GetDeviceRemovedReason());DX(hr);}
        gpu.next();
        lastPresented=1;
        if(fg){
            auto res=slDLSSGGetState(vp,state,nullptr);
            ++fgChecks;
            if(!slCheck(res,"FG status")||state.status!=sl::DLSSGStatus::eOk){
                if(!badFrames)trace("FG status flags: 0x%x",unsigned(state.status));
                if(++badFrames>=15){setFrameGeneration(false);fgSupported=false;}
            }else{
                badFrames=0;
                lastPresented=state.numFramesActuallyPresented;
                if(lastPresented>1)extraFrames+=lastPresented-1;
                if(fgChecks==1||fgChecks==30||fgChecks%300==0)
                    trace("FG query %llu: status=%d presented=%u",fgChecks,(int)state.status,state.numFramesActuallyPresented);
            }
        }
        actuallyPresented+=lastPresented;
    }
    void free(){
        setFrameGeneration(false);
        if(quality)slCheck(slFreeResources(sl::kFeatureDLSS,vp),"release SR");
        if(fgSupported)slCheck(slFreeResources(sl::kFeatureDLSS_G,vp),"release FG");
    }
};
}
