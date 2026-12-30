#pragma once
#include "interop.hpp"
#include "neural.hpp"

namespace direct {
struct Display {
    wjm::GPU gpu;
    wjm::Upscaler dl;
    Neural nr;
    bool nrReset=true;
    SharedImage scene,motion,depth,upscaled,output;
    wjm::Image hudless,ui;
    ComPtr<ID3D12RootSignature> root;
    wjm::Pipeline copy,blend,motionPass;
    ComPtr<IWICImagingFactory> wic;
    unsigned index=0,quality=1,requested=1;
    bool initialized=false,midFrame=false,reset=true,imageReady=false,stationary=false,
         pendingFrame=false,uiReady=false,changing=false,debug=false;
    unsigned interopFrames=0,emptyFrames=0;
    double lastTiming=0,baseRate=0,worldRate=0,presentRate=0;
    uint64_t lastIndex=0,lastWorld=0,lastPresents=0;
    // Query the game's DXGI budget on the scene adapter. This is not the
    // total device usage reported by a system monitor. No GPU fence needed.
    ComPtr<IDXGIAdapter3> budgetAdapter;
    DXGI_QUERY_VIDEO_MEMORY_INFO localMemory{},sharedMemory{};
    uint64_t peakLocal=0;
    void sampleMemory(){
        if(!budgetAdapter)return;
        DXGI_QUERY_VIDEO_MEMORY_INFO info{};
        if(SUCCEEDED(budgetAdapter->QueryVideoMemoryInfo(0,DXGI_MEMORY_SEGMENT_GROUP_LOCAL,&info))){
            localMemory=info;
            peakLocal=std::max<uint64_t>(peakLocal,info.CurrentUsage);
        }
        if(SUCCEEDED(budgetAdapter->QueryVideoMemoryInfo(0,DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL,&info)))
            sharedMemory=info;
    }
    SceneInfo last{};
    // Optional GPU counters for the native part of a benchmark. The world
    // profiler cannot see commands emitted by Streamline. Reuse the slot's
    // existing fence, so collecting these never waits for a new frame.
    struct DisplayTimes {
        static constexpr UINT stride=4;
        ComPtr<ID3D12QueryHeap> heap;
        wjm::Res data;
        bool pending[wjm::frames]{};
        uint64_t frequency=0, samples=0, ticks[3]{};
        void init(wjm::GPU& gpu){
            D3D12_QUERY_HEAP_DESC desc{};
            desc.Type=D3D12_QUERY_HEAP_TYPE_TIMESTAMP;
            desc.Count=stride*wjm::frames;
            if(FAILED(gpu.queue->GetTimestampFrequency(&frequency))||!frequency)return;
            if(FAILED(gpu.device->CreateQueryHeap(&desc,IID_PPV_ARGS(&heap))))return;
            data=gpu.buffer(sizeof(uint64_t)*desc.Count,D3D12_HEAP_TYPE_READBACK);
        }
        void mark(wjm::GPU& gpu,UINT i){
            if(!heap)return;
            const UINT slot=gpu.slot, first=stride*slot;
            const size_t start=first*sizeof(uint64_t);
            if(!i&&pending[slot]){
                D3D12_RANGE range{start,start+stride*sizeof(uint64_t)};
                void* src=nullptr;
                DX(data->Map(0,&range,&src));
                const auto* times=static_cast<const uint64_t*>(src)+first;
                if(times[0]<=times[1]&&times[1]<=times[2]&&times[2]<=times[3]){
                    ++samples;
                    for(UINT j=0;j<stride-1;++j)ticks[j]+=times[j+1]-times[j];
                }
                D3D12_RANGE none{0,0};data->Unmap(0,&none);
                pending[slot]=false;
            }
            gpu.cmd()->EndQuery(heap.Get(),D3D12_QUERY_TYPE_TIMESTAMP,first+i);
            if(i==stride-1){
                gpu.cmd()->ResolveQueryData(heap.Get(),D3D12_QUERY_TYPE_TIMESTAMP,first,stride,data.Get(),start);
                pending[slot]=true;
            }
        }
        void report(Object out){
            if(!heap)return;
            out.Set("timeSamples",double(samples));
            out.Set("srStageMs",1000.*ticks[0]/frequency);
            out.Set("postStageMs",1000.*ticks[1]/frequency);
            out.Set("uiStageMs",1000.*ticks[2]/frequency);
        }
    } timings;
    void programs(){
        D3D12_DESCRIPTOR_RANGE table{};
        table.RangeType=D3D12_DESCRIPTOR_RANGE_TYPE_SRV;table.NumDescriptors=2;
        D3D12_ROOT_PARAMETER binding{};
        binding.ParameterType=D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;binding.DescriptorTable={1,&table};
        binding.ShaderVisibility=D3D12_SHADER_VISIBILITY_PIXEL;
        D3D12_ROOT_SIGNATURE_DESC rootDesc{};rootDesc.NumParameters=1;rootDesc.pParameters=&binding;
        ComPtr<ID3DBlob> data,err;
        DX(D3D12SerializeRootSignature(&rootDesc,D3D_ROOT_SIGNATURE_VERSION_1,&data,&err));
        DX(gpu.device->CreateRootSignature(0,data->GetBufferPointer(),data->GetBufferSize(),IID_PPV_ARGS(&root)));
        auto vs=wjm::bytes("data/dx12/screenVS.cso");
        auto build=[&](const char* file,wjm::Pipeline& pipeline,DXGI_FORMAT fmt=wjm::SDR){
            auto ps=wjm::bytes(file);
            D3D12_GRAPHICS_PIPELINE_STATE_DESC p{};p.pRootSignature=root.Get();
            p.VS={vs.data(),vs.size()};p.PS={ps.data(),ps.size()};
            p.RasterizerState.FillMode=D3D12_FILL_MODE_SOLID;p.RasterizerState.CullMode=D3D12_CULL_MODE_NONE;
            p.RasterizerState.DepthClipEnable=TRUE;p.BlendState.RenderTarget[0].RenderTargetWriteMask=D3D12_COLOR_WRITE_ENABLE_ALL;
            p.SampleMask=UINT_MAX;p.SampleDesc.Count=1;p.PrimitiveTopologyType=D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
            p.NumRenderTargets=1;p.RTVFormats[0]=fmt;
            DX(gpu.device->CreateGraphicsPipelineState(&p,IID_PPV_ARGS(&pipeline)));
        };
        build("data/dx12/scenePS.cso",copy);build("data/dx12/combinePS.cso",blend);
        build("data/dx12/motionPS.cso",motionPass,wjm::MOTION);
    }
    void allocate(){
        const auto w=gpu.width,h=gpu.height;
        dl.configure(quality,w,h);
        unsigned iw=dl.inputW,ih=dl.inputH;
        if(dl.quality)scene.allocate(gpu,iw,ih,wjm::HDR,"WJM linear scene",-1,5);
        depth.allocate(gpu,iw,ih,DXGI_FORMAT_R32_FLOAT,"WJM visible depth",-1,6);
        motion.allocate(gpu,iw,ih,wjm::MOTION,"WJM temporal motion",-1,7);
        if(dl.quality&&!upscaled.image.res)
            upscaled.allocate(gpu,w,h,wjm::HDR,"WJM reconstructed scene",-1,-1,true);
        else if(!dl.quality)upscaled.reset();
        if(!output.image.res){
            output.allocate(gpu,w,h,DXGI_FORMAT_B8G8R8A8_UNORM,"WJM graded scene",0,4);
            ui=gpu.tex(w,h,wjm::SDR,1);
            hudless=gpu.tex(w,h,wjm::SDR,2,3);
            gpu.prepareCpuHUD();
        }
        gpu.device->CreateShaderResourceView(motion.image.res.Get(),nullptr,gpu.srv.at(10));
        nr.prepare(gpu,ui);
        dl.setFrameGeneration(requested);
        imageReady=uiReady=stationary=false;reset=true;last=SceneInfo::stationary(w,h);
        trace("[%.2fs] Native presentation %ux%u / scene %ux%u / DX12 shared GPU memory",wjm::runtime(),w,h,iw,ih);
    }
    void init(Obj settings){
        if(initialized)return;
        auto& d=driver();auto& win=window();
        if(!win.hwnd||!d.dxQueue)throw std::runtime_error("Window and scene device must precede presentation");
        auto log=wjm::wide(settings.text("log"));
        if(!log.empty())_wfopen_s(&gameLog,log.c_str(),L"wt");
        debug=settings.flag("debug");
        nr.available=settings.flag("nrVerified");nr.requested=settings.flag("nr");
        nr.strength=float(std::clamp(settings.number("nrStrength",.65),.0,1.));
        quality=settings.u("quality",1);requested=settings.u("frames",1);
        CoInitializeEx(nullptr,COINIT_MULTITHREADED);
        DX(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&wic)));
        trace("wjm-space Windows x64 | same-queue D3D12 renderer | HWND=%p",win.hwnd);
        gpu.create(win.hwnd,settings.u("width",win.w),settings.u("height",win.h),false,d.dxDevice.Get(),d.dxQueue.Get());
        DX(gpu.cmd()->Close());
        dl.fgDepth=DXGI_FORMAT_R32_FLOAT;dl.fgUI=wjm::SDR;dl.init(gpu);
        if(settings.flag("timings"))timings.init(gpu);
        programs();allocate();initialized=true;
        if(SUCCEEDED(gpu.adapter.As(&budgetAdapter)))sampleMemory();
        lastTiming=wjm::runtime();
    }
    void resize(Obj settings){
        if(!initialized||midFrame)throw std::runtime_error("Display resize during render");
        auto width=settings.u("width",gpu.width),height=settings.u("height",gpu.height);
        auto q=settings.u("quality",quality),fg=settings.u("frames",requested);
        if(width<8||height<8)return;
        requested=fg;
        if(width==gpu.width&&height==gpu.height&&q==quality){
            dl.setFrameGeneration(fg);return;
        }
        gpu.flush();nr.stop();dl.free();gpu.flush();
        // Release old input attachments as a group before allocating any
        // replacements. Pure SR mode changes can reuse all output-sized views.
        scene.reset();motion.reset();depth.reset();
        if(width!=gpu.width||height!=gpu.height){
            output.reset();upscaled.reset();ui={};hudless={};
        }else if(!q)upscaled.reset();
        quality=q;gpu.resize(width,height);allocate();pendingFrame=false;
    }
    void begin(){
        if(pendingFrame||midFrame)return;
        dl.begin(index+1);pendingFrame=true;
    }
    void fromEngine(const Texture& src,SharedImage& dst){
        auto& d=driver();
        auto cmd=d.dev.CreateCommandEncoder();dst.copy(cmd,src,true);
        auto commands=cmd.Finish();d.queue.Submit(1,&commands);dst.end();
    }
    bool resolve(const CallbackInfo& args){
        if(!initialized||midFrame)return false;
        auto& d=driver();
        auto& color=handle<Texture>(args[1]);auto& velocity=handle<Texture>(args[2]);auto& z=handle<Texture>(args[3]);
        if(color.GetWidth()!=dl.inputW||color.GetHeight()!=dl.inputH){
            trace("Skipped mismatched dimensions %ux%u / %ux%u",color.GetWidth(),color.GetHeight(),dl.inputW,dl.inputH);
            reset=true;return false;
        }
        begin();auto cmd=d.dev.CreateCommandEncoder();
        if(dl.quality)scene.copy(cmd,color,true);
        depth.copy(cmd,z,true);motion.copy(cmd,velocity,true);
        auto commands=cmd.Finish();d.queue.Submit(1,&commands);
        if(dl.quality)scene.end();
        depth.end();motion.end();
        last=SceneInfo::from(args[5]);
        nrReset=reset||stationary||last.reset!=0;
        auto constants=last.build(reset||stationary);reset=false;stationary=false;
        gpu.start(index);auto* c=gpu.cmd();
        dl.submit(constants);pendingFrame=false;midFrame=true;
        depth.image.set(c,wjm::SRVREAD);motion.image.set(c,wjm::SRVREAD);
        if(dl.quality){scene.image.set(c,wjm::SRVREAD);upscaled.image.set(c,wjm::UAV);}
        timings.mark(gpu,0);
        const bool resolved=dl.evaluate(c,depth.image,motion.image,scene.image,upscaled.image);
        timings.mark(gpu,1);
        if(dl.quality){scene.common(c);upscaled.common(c);}
        // The same native command queue gives ordering across the resampler
        // and the remaining glare, tone-mapping and grading passes.
        gpu.submit();
        depth.image.state=motion.image.state=D3D12_RESOURCE_STATE_COMMON;
        if(resolved){
            auto to=d.dev.CreateCommandEncoder();
            upscaled.copy(to,handle<Texture>(args[4]),false);
            auto finished=to.Finish();d.queue.Submit(1,&finished);upscaled.end();
        }
        DX(c->Reset(gpu.active().memory.Get(),nullptr));
        ++interopFrames;
        return resolved;
    }
    void clear(SharedImage& target,float v=0){
        static const D3D12_RECT* noRects=nullptr;
        auto cmd=gpu.cmd();target.image.set(cmd,wjm::TARGET);
        float col[4]={v,v,v,v};
        cmd->ClearRenderTargetView(target.image.view,col,0,noRects);
    }
    void idle(){
        begin();gpu.start(index);
        auto cmd=gpu.cmd();
        auto info=SceneInfo::stationary(gpu.width,gpu.height);
        auto constants=info.build(!stationary||reset);dl.submit(constants);
        pendingFrame=false;reset=false;stationary=true;midFrame=true;
        clear(depth);clear(motion);
        depth.image.set(cmd,wjm::SRVREAD);motion.image.set(cmd,wjm::SRVREAD);
        if(dl.fg&&dl.token){
            auto depthTag=wjm::Upscaler::ref(depth.image);auto vectorTag=wjm::Upscaler::ref(motion.image);
            sl::Extent size{0,0,dl.inputW,dl.inputH};
            sl::ResourceTag tags[]={
                {&depthTag,sl::kBufferTypeDepth,sl::ResourceLifecycle::eValidUntilPresent,&size},
                {&vectorTag,sl::kBufferTypeMotionVectors,sl::ResourceLifecycle::eValidUntilPresent,&size}
            };
            slCheck(slSetTagForFrame(*dl.token,dl.vp,tags,2,cmd),"paused frame");
        }
        ++emptyFrames;
    }
    void interfaceUpload(Value pixels){
        if(!known(pixels)&&uiReady)return;
        auto* dst=gpu.active().pixels;
        // A flight HUD patch is relative to the last complete overlay. Only
        // copy those rows, never stale bytes from the rotating upload heap.
        if(known(pixels)&&pixels.IsArray()){
            Obj patches(pixels);
            const UINT count=patches.length();
            D3D12_BOX boxes[12];
            if(!uiReady||!count||count>_countof(boxes))throw std::runtime_error("Invalid UI patch list");
            for(UINT i=0;i<count;++i){
                Obj patch(patches.at(i));
                const UINT x=patch.u("x",UINT_MAX),y=patch.u("y",UINT_MAX);
                const UINT w=patch.u("width"),h=patch.u("height");
                if(!w||!h||x>=gpu.width||y>=gpu.height||w>gpu.width-x||h>gpu.height-y)
                    throw std::runtime_error("UI patch outside display");
                Bytes src(patch["pixels"]);
                const UINT guard=patch.u("guard");
                if(guard>64)throw std::runtime_error("Invalid UI patch padding");
                const size_t pitch=(size_t(w)+2*guard)*4;
                if(src.size!=pitch*(size_t(h)+2*guard))throw std::runtime_error("Wrong UI patch extent");
                for(UINT row=0;row<h;++row)
                    memcpy(dst+size_t(y+row)*gpu.uiStride+size_t(x)*4,
                           src.ptr+(size_t(row)+guard)*pitch+4*guard,size_t(w)*4);
                boxes[i]={x,y,0,x+w,y+h,1};
            }
            gpu.uploadUI(ui,wjm::SDR,boxes,count);
            return;
        }
        if(!known(pixels))memset(dst,0,size_t(gpu.uiStride)*gpu.height);
        else{
            Bytes src(pixels);
            if(src.size!=size_t(gpu.width)*gpu.height*4)throw std::runtime_error("Wrong UI extent");
            if(gpu.uiStride==4*gpu.width)memcpy(dst,src.ptr,src.size);
            else for(UINT row=0;row<gpu.height;++row)memcpy(dst+size_t(row)*gpu.uiStride,src.ptr+size_t(row)*gpu.width*4,size_t(gpu.width)*4);
        }
        gpu.uploadUI(ui,wjm::SDR);uiReady=true;
    }
    void draw(wjm::Image& to,wjm::Pipeline& pipeline,unsigned slot=0){
        auto cmd=gpu.cmd();
        to.set(cmd,wjm::TARGET);cmd->OMSetRenderTargets(1,&to.view,FALSE,nullptr);
        ID3D12DescriptorHeap* tables[]={gpu.srv.heap.Get()};
        cmd->SetDescriptorHeaps(1,tables);cmd->SetGraphicsRootSignature(root.Get());
        auto table=gpu.srv.heap->GetGPUDescriptorHandleForHeapStart();
        table.ptr+=size_t(slot)*gpu.srv.step;
        cmd->SetGraphicsRootDescriptorTable(0,table);
        gpu.rect(gpu.width,gpu.height);cmd->SetPipelineState(pipeline.Get());
        cmd->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        cmd->DrawInstanced(3,1,0,0);
    }
    void present(Value color,Value overlay,const std::wstring& capture){
        if(!initialized)return;
        if(!midFrame)idle();
        auto cmd=gpu.cmd();
        if(known(color)){
            auto& src=handle<Texture>(color);
            if(src.GetWidth()==gpu.width&&src.GetHeight()==gpu.height){
                fromEngine(src,output);imageReady=true;
            }
        }
        if(!imageReady){clear(output);imageReady=true;}
        output.image.set(cmd,wjm::SRVREAD);
        if(!stationary)timings.mark(gpu,2);
        interfaceUpload(overlay);
        // The final compositor reads the original graded view directly.
        // Only native NR and Streamline FG consume the extra RGBA copy.
        if((dl.fg&&dl.token)||(!stationary&&known(color)&&nr.ready())){
            draw(hudless,copy);hudless.set(cmd,wjm::SRVREAD);
        }
        // Evaluate only on newly resolved world frames. HUD-only repaints
        // can reuse the last result without feeding it back into history.
        if(!stationary&&known(color)&&nr.ready()){
            motion.image.set(cmd,wjm::SRVREAD);
            draw(nr.velocity,motionPass,10);
            nr.shown=nr.apply(cmd,hudless,nrReset);
        }else if(known(color)||!nr.ready())nr.shown=false;
        draw(gpu.target(),blend,nr.shown?8:0);
        dl.tagPresentation(cmd,nr.shown?nr.color:hudless,ui);
        if(!stationary)timings.mark(gpu,3);
        wjm::Res memory;
        if(!capture.empty())memory=gpu.capture();
        gpu.target().set(cmd,wjm::PRESENT);
        gpu.submit();dl.present(gpu);
        output.image.state=depth.image.state=motion.image.state=D3D12_RESOURCE_STATE_COMMON;
        midFrame=false;++index;window().hasImage=true;
        if(memory)gpu.writeCapture(wic.Get(),memory,capture);
        if(debug&&(index%60==0||index<5))gpu.diagnostics();
        const double t=wjm::runtime(),delta=t-lastTiming;
        if(delta>.5){
            baseRate=(index-lastIndex)/delta;presentRate=(dl.actuallyPresented-lastPresents)/delta;
            worldRate=(interopFrames-lastWorld)/delta;lastWorld=interopFrames;
            sampleMemory();
            lastIndex=index;lastPresents=dl.actuallyPresented;lastTiming=t;
        }
        if(index==1||index%300==0)trace("[%.2fs] frame=%u SR=%llu FG=%llu present=%llu extra=%llu",t,index,dl.evaluations,dl.fgChecks,dl.actuallyPresented,dl.extraFrames);
    }
    Object state(Env env){
        auto out=Object::New(env);
        out.Set("nr",nr.requested);out.Set("nrStatus",nr.status);out.Set("nrCode",nr.code);
        out.Set("nrCalls",nr.calls);out.Set("nrStarts",nr.starts);out.Set("nrShown",nr.shown);
        out.Set("width",gpu.width);out.Set("height",gpu.height);out.Set("sceneWidth",dl.inputW);out.Set("sceneHeight",dl.inputH);
        out.Set("quality",dl.quality);out.Set("srSupported",dl.srSupported);out.Set("reflex",dl.reflex);
        out.Set("fgSupported",dl.fgSupported);out.Set("fg",dl.currentFG);out.Set("maxFG",dl.choice.extra);out.Set("dynamic",dl.choice.dynamic);
        out.Set("status",unsigned(dl.state.status));out.Set("badFrames",dl.badFrames);out.Set("failed",dl.failed);
        out.Set("evaluationBudgetWarnings",double(dl.evaluationBudgetWarnings));
        out.Set("frame",index);out.Set("resolves",interopFrames);out.Set("static",emptyFrames);
        out.Set("evaluations",double(dl.evaluations));out.Set("presents",double(dl.actuallyPresented));out.Set("generated",double(dl.extraFrames));
        out.Set("fps",baseRate);out.Set("displayFPS",presentRate);out.Set("name",wjm::utf8(gpu.description.Description));
        out.Set("worldFPS",worldRate);
        timings.report(out);
        constexpr double mib=1024.*1024.;
        out.Set("vramUsedMiB",localMemory.CurrentUsage/mib);
        out.Set("vramBudgetMiB",localMemory.Budget/mib);
        out.Set("vramPeakMiB",peakLocal/mib);
        out.Set("nonLocalMiB",sharedMemory.CurrentUsage/mib);
        return out;
    }
    void close(){
        if(!initialized)return;
        initialized=false;
        trace("Done frames=%u world=%u static=%u DLSS=%llu FG=%llu presents=%llu extra=%llu",
            index,interopFrames,emptyFrames,dl.evaluations,dl.fgChecks,dl.actuallyPresented,dl.extraFrames);
        gpu.flush();nr.stop();dl.free();gpu.releaseSwap();gpu.diagnostics();
        timings={};
        output.reset();scene.reset();depth.reset();motion.reset();upscaled.reset();
        if(gpu.sl){slShutdown();gpu.sl=false;}
        std::lock_guard guard(traceGate);
        if(gameLog){fclose(gameLog);gameLog=nullptr;}
    }
};
inline Display& display(){static auto* value=new Display;return *value;}
inline Value screen(const CallbackInfo& a){
    return safe(a,[&]()->Value{
        auto& view=display();Env env=a.Env();
        if(!driver().work.empty()&&uint(a[0])!=4)driver().kick();
        switch(uint(a[0])){
        case 0:view.init(Obj(a[1]));return view.state(env);
        case 1:view.begin();break;
        case 2:return Napi::Boolean::New(env,view.resolve(a));
        case 3:view.present(a[1],a[2],wjm::wide(utf(a[3])));break;
        case 4:return view.state(env);
        case 5:view.resize(Obj(a[1]));return view.state(env);
        case 6:view.close();break;
        case 7:view.reset=true;break;
        case 8:
            if(view.initialized&&!view.midFrame&&!view.pendingFrame){
                view.gpu.flush();view.nr.stop();view.nr.requested=boolean(a[1]);
                view.nr.prepare(view.gpu,view.ui);view.reset=true;
            }
            return view.state(env);
        }
        return env.Undefined();
    });
}
}
