#pragma once
#include "rtx.hpp"
#include <d3dcompiler.h>
#include <wincodec.h>
#include <DirectXMath.h>
#include <stdexcept>
#include <filesystem>
#include <fstream>
#include <array>
#include <chrono>
#include <functional>
#include <sstream>

namespace wjm {
using Clock=std::chrono::steady_clock;
inline auto launchTime=Clock::now();
inline double runtime(){return std::chrono::duration<double>(Clock::now()-launchTime).count();}
inline void check(HRESULT hr,const char* what){
    if(FAILED(hr)){
        char msg[512];sprintf_s(msg,"%s (0x%08X)",what,unsigned(hr));
        trace("ERROR %s",msg);
        throw std::runtime_error(msg);
    }
}
#define DX(cmd) ::wjm::check((cmd),#cmd)

inline std::wstring wide(const std::string& s){
    if(s.empty())return {};
    int n=MultiByteToWideChar(CP_UTF8,0,s.c_str(),(int)s.size(),nullptr,0);
    std::wstring w(n,L' ');
    MultiByteToWideChar(CP_UTF8,0,s.c_str(),(int)s.size(),w.data(),n);return w;
}
inline std::string utf8(const std::wstring& s){
    if(s.empty())return {};
    int n=WideCharToMultiByte(CP_UTF8,0,s.c_str(),(int)s.size(),nullptr,0,nullptr,nullptr);
    std::string str(n,' ');
    WideCharToMultiByte(CP_UTF8,0,s.c_str(),(int)s.size(),str.data(),n,nullptr,nullptr);return str;
}
inline std::vector<uint8_t> bytes(const std::string& name){
    std::ifstream f(name,std::ios::binary|std::ios::ate);
    if(!f)throw std::runtime_error("Cannot open "+name);
    auto len=f.tellg();
    if(len<=0||len>1024ll*1024*1024)throw std::runtime_error("Invalid size "+name);
    std::vector<uint8_t> data((size_t)len);f.seekg(0);f.read((char*)data.data(),len);
    if(!f)throw std::runtime_error("Cannot read "+name);
    return data;
}
using Res=ComPtr<ID3D12Resource>;
using Pipeline=ComPtr<ID3D12PipelineState>;
using State=D3D12_RESOURCE_STATES;
using Cmd=ID3D12GraphicsCommandList;
constexpr State PSREAD=D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
    SRVREAD=D3D12_RESOURCE_STATE_ALL_SHADER_RESOURCE,TARGET=D3D12_RESOURCE_STATE_RENDER_TARGET,
    WRITEDEPTH=D3D12_RESOURCE_STATE_DEPTH_WRITE,UAV=D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
    TOCOPY=D3D12_RESOURCE_STATE_COPY_DEST, FROMCOPY=D3D12_RESOURCE_STATE_COPY_SOURCE,
    PRESENT=D3D12_RESOURCE_STATE_PRESENT;
constexpr DXGI_FORMAT SDR=DXGI_FORMAT_R8G8B8A8_UNORM,HDR=DXGI_FORMAT_R16G16B16A16_FLOAT,
    MOTION=DXGI_FORMAT_R16G16_FLOAT, DEPTH=DXGI_FORMAT_D32_FLOAT;
constexpr UINT frames=3;
struct Image {
    Res res;
    State state=PRESENT;
    unsigned w=0,h=0;
    D3D12_CPU_DESCRIPTOR_HANDLE view{};
    void set(Cmd* cmd,State to){
        if(state==to)return;
        D3D12_RESOURCE_BARRIER b{};
        b.Type=D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
        b.Transition={res.Get(),D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,state,to};
        cmd->ResourceBarrier(1,&b);state=to;
    }
};
struct Heap {
    ComPtr<ID3D12DescriptorHeap> heap;
    UINT step{};
    void init(ID3D12Device* device,D3D12_DESCRIPTOR_HEAP_TYPE type,UINT size,bool visible=false){
        D3D12_DESCRIPTOR_HEAP_DESC d={type,size,visible?D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE:D3D12_DESCRIPTOR_HEAP_FLAG_NONE,0};
        DX(device->CreateDescriptorHeap(&d,IID_PPV_ARGS(&heap)));
        step=device->GetDescriptorHandleIncrementSize(type);
    }
    D3D12_CPU_DESCRIPTOR_HANDLE at(int i)const{return {heap->GetCPUDescriptorHandleForHeapStart().ptr+size_t(i)*step};}
};
struct FrameSlot {
    ComPtr<ID3D12CommandAllocator> memory;
    Res constants,ui;
    unsigned char *data=nullptr,*pixels=nullptr;
    uint64_t last=0;
};
inline BYTE* mapped(ID3D12Resource* b){
    void* result=nullptr;D3D12_RANGE range{0,0};DX(b->Map(0,&range,&result));return (BYTE*)result;
}
struct GPU {
    ComPtr<IDXGIFactory6> factory;
    ComPtr<IDXGIAdapter1> adapter;
    DXGI_ADAPTER_DESC1 description{};
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    ComPtr<IDXGISwapChain3> swap;
    ComPtr<ID3D12GraphicsCommandList> list;
    ComPtr<ID3D12Fence> fence;
    HANDLE completion=nullptr;
    uint64_t sequence=0;
    FrameSlot slots[frames];
    Image back[frames];
    Heap rtv,dsv,srv;
    uint32_t width=0,height=0,slot=0,bufferIndex=0;
    UINT swapFlags=0,uiStride=0;
    bool sl=false, tearing=false, gpuHUD=false;
    std::vector<Res> staging;
    FrameSlot& active(){return slots[slot];}
    Cmd* cmd()const{return list.Get();}
    Image& target(){return back[bufferIndex];}
    ~GPU(){if(completion)CloseHandle(completion);}
    void create(HWND hwnd,UINT w,UINT h,bool debugLayer,ID3D12Device* activeDevice=nullptr,ID3D12CommandQueue* activeQueue=nullptr){
        sl=initSL(activeDevice!=nullptr);
        if(debugLayer){
            ComPtr<ID3D12Debug> debug;
            if(SUCCEEDED(D3D12GetDebugInterface(IID_PPV_ARGS(&debug))))debug->EnableDebugLayer();
        }
        trace("[%.3fs] Streamline init %d",runtime(),sl);
        DX(CreateDXGIFactory2(0,IID_PPV_ARGS(&factory)));
        for(UINT i=0;;i++){
            ComPtr<IDXGIAdapter1> a;
            if(FAILED(factory->EnumAdapterByGpuPreference(i,DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE,IID_PPV_ARGS(&a))))break;
            DXGI_ADAPTER_DESC1 d{};a->GetDesc1(&d);
            if(d.Flags&DXGI_ADAPTER_FLAG_SOFTWARE)continue;
            if(activeDevice){
                LUID uid=activeDevice->GetAdapterLuid();
                if(uid.HighPart!=d.AdapterLuid.HighPart||uid.LowPart!=d.AdapterLuid.LowPart)continue;
                adapter=a;description=d;break;
            }
            if(!adapter||d.VendorId==0x10de){adapter=a;description=d;}
            if(d.VendorId==0x10de)break;
        }
        if(!adapter)throw std::runtime_error("No DirectX 12 hardware adapter");
        trace("Adapter: %s",utf8(description.Description).c_str());
        if(activeDevice)device=activeDevice;
        else DX(D3D12CreateDevice(adapter.Get(),D3D_FEATURE_LEVEL_12_0,IID_PPV_ARGS(&device)));
        if(sl&&!slCheck(slSetD3DDevice(device.Get()),"D3D device")){slShutdown();sl=false;}
        trace("[%.3fs] Device ready",runtime());
        D3D12_COMMAND_QUEUE_DESC q{};
        q.Type=D3D12_COMMAND_LIST_TYPE_DIRECT;
        if(activeQueue)queue=activeQueue;
        else DX(device->CreateCommandQueue(&q,IID_PPV_ARGS(&queue)));
        DX(device->CreateFence(0,D3D12_FENCE_FLAG_NONE,IID_PPV_ARGS(&fence)));
        completion=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        if(!completion)throw std::runtime_error("No GPU fence event");
        for(auto& f:slots){
            DX(device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT,IID_PPV_ARGS(&f.memory)));
            f.constants=buffer(8192);f.data=mapped(f.constants.Get());
        }
        DX(device->CreateCommandList(0,D3D12_COMMAND_LIST_TYPE_DIRECT,slots[0].memory.Get(),nullptr,IID_PPV_ARGS(&list)));
        rtv.init(device.Get(),D3D12_DESCRIPTOR_HEAP_TYPE_RTV,16);
        dsv.init(device.Get(),D3D12_DESCRIPTOR_HEAP_TYPE_DSV,4);
        srv.init(device.Get(),D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV,24,true);
        BOOL allow=FALSE;
        tearing=SUCCEEDED(factory->CheckFeatureSupport(DXGI_FEATURE_PRESENT_ALLOW_TEARING,&allow,sizeof(allow)))&&allow;
        swapFlags=tearing?DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING:0;
        DXGI_SWAP_CHAIN_DESC1 sc{};
        sc.Width=w;sc.Height=h;sc.Format=SDR;
        sc.SampleDesc.Count=1;sc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
        sc.BufferCount=frames;sc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;
        sc.Flags=swapFlags;sc.Scaling=DXGI_SCALING_STRETCH;
        ComPtr<IDXGISwapChain1> sw;
        DX(factory->CreateSwapChainForHwnd(queue.Get(),hwnd,&sc,nullptr,nullptr,&sw));
        DX(sw.As(&swap));
        factory->MakeWindowAssociation(hwnd,DXGI_MWA_NO_ALT_ENTER);
        buffers(w,h);
    }
    void buffers(uint32_t w,uint32_t h){
        width=w;height=h;uiStride=(w*4+255)&~255u;
        for(UINT i=0;i<frames;i++){
            Image& b=back[i];b.state=PRESENT;b.w=w;b.h=h;
            DX(swap->GetBuffer(i,IID_PPV_ARGS(&b.res)));
            b.view=rtv.at(i);
            device->CreateRenderTargetView(b.res.Get(),nullptr,b.view);
            slots[i].ui.Reset();slots[i].pixels=nullptr;
        }
    }
    void prepareCpuHUD(){
        for(auto& f:slots)if(!f.ui){
            f.ui=buffer(uint64_t(uiStride)*height);f.pixels=mapped(f.ui.Get());
        }
    }
    void wait(uint64_t stamp){
        if(fence->GetCompletedValue()<stamp){
            DX(fence->SetEventOnCompletion(stamp,completion));
            if(WaitForSingleObject(completion,15000)!=WAIT_OBJECT_0){
                DX(device->GetDeviceRemovedReason());
                throw std::runtime_error("GPU fence timeout");
            }
        }
        if(fence->GetCompletedValue()==UINT64_MAX)DX(device->GetDeviceRemovedReason());
    }
    void flush(){
        DX(queue->Signal(fence.Get(),++sequence));wait(sequence);staging.clear();
    }
    void resize(UINT w,UINT h){
        if(w==width&&h==height)return;
        flush();
        for(auto& b:back)b.res.Reset();
        DX(swap->ResizeBuffers(frames,w,h,SDR,swapFlags));
        buffers(w,h);
    }
    void start(uint64_t frame){
        slot=static_cast<uint32_t>(frame%frames);
        bufferIndex=swap->GetCurrentBackBufferIndex();
        auto& f=active();wait(f.last);
        DX(f.memory->Reset());DX(list->Reset(f.memory.Get(),nullptr));
    }
    void submit(){
        DX(list->Close());ID3D12CommandList* lists[]={list.Get()};queue->ExecuteCommandLists(1,lists);
    }
    void next(){
        DX(queue->Signal(fence.Get(),++sequence));active().last=sequence;
    }
    Res buffer(uint64_t size,D3D12_HEAP_TYPE type=D3D12_HEAP_TYPE_UPLOAD){
        D3D12_HEAP_PROPERTIES props{};props.Type=type;props.CreationNodeMask=props.VisibleNodeMask=1;
        D3D12_RESOURCE_DESC b{};b.Dimension=D3D12_RESOURCE_DIMENSION_BUFFER;b.Width=size;b.Height=b.DepthOrArraySize=b.MipLevels=1;b.SampleDesc.Count=1;
        b.Layout=D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        Res r;
        DX(device->CreateCommittedResource(&props,D3D12_HEAP_FLAG_NONE,&b,
           type==D3D12_HEAP_TYPE_READBACK?TOCOPY:D3D12_RESOURCE_STATE_GENERIC_READ,nullptr,IID_PPV_ARGS(&r)));
        return r;
    }
    Image tex(unsigned w,unsigned h,DXGI_FORMAT fmt,int slotNo,int rt=-1,bool depth=false,bool storage=false,unsigned layers=1,unsigned mips=1,bool readyToSample=false){
        Image image;
        image.w=w;image.h=h;
        D3D12_HEAP_PROPERTIES props{};props.Type=D3D12_HEAP_TYPE_DEFAULT;props.CreationNodeMask=props.VisibleNodeMask=1;
        D3D12_RESOURCE_DESC d{};
        d.Dimension=D3D12_RESOURCE_DIMENSION_TEXTURE2D;d.Width=w;d.Height=h;d.MipLevels=(UINT16)mips;
        d.DepthOrArraySize=(UINT16)layers;d.Format=depth?DXGI_FORMAT_R32_TYPELESS:fmt;d.SampleDesc.Count=1;
        D3D12_CLEAR_VALUE clear{};
        clear.Format=depth?DEPTH:fmt;clear.DepthStencil.Depth=rt==0?1.f:0.f;
        if(rt>=0){
            d.Flags=depth?D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL:D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
            image.state=depth?WRITEDEPTH:TARGET;
        }else image.state=storage?UAV:TOCOPY;
        if(storage)d.Flags|=D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
        if(readyToSample)image.state=SRVREAD;
        DX(device->CreateCommittedResource(&props,D3D12_HEAP_FLAG_NONE,&d,image.state,depth?&clear:nullptr,IID_PPV_ARGS(&image.res)));
        if(rt>=0){
            if(depth){
                image.view=dsv.at(rt);
                D3D12_DEPTH_STENCIL_VIEW_DESC view{};view.Format=DEPTH;view.ViewDimension=D3D12_DSV_DIMENSION_TEXTURE2D;
                device->CreateDepthStencilView(image.res.Get(),&view,image.view);
            }else{
                image.view=rtv.at(rt);device->CreateRenderTargetView(image.res.Get(),nullptr,image.view);
            }
        }
        if(slotNo>=0){
            D3D12_SHADER_RESOURCE_VIEW_DESC v{};
            v.Format=depth?DXGI_FORMAT_R32_FLOAT:fmt;
            v.Shader4ComponentMapping=D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
            if(layers>1){v.ViewDimension=D3D12_SRV_DIMENSION_TEXTURE2DARRAY;v.Texture2DArray.ArraySize=layers;v.Texture2DArray.MipLevels=mips;}
            else {v.ViewDimension=D3D12_SRV_DIMENSION_TEXTURE2D;v.Texture2D.MipLevels=mips;}
            device->CreateShaderResourceView(image.res.Get(),&v,srv.at(slotNo));
        }
        return image;
    }
    size_t populate(Image& im,const uint8_t* data,size_t size){
        auto desc=im.res->GetDesc();UINT count=desc.DepthOrArraySize*desc.MipLevels;
        std::vector<D3D12_PLACED_SUBRESOURCE_FOOTPRINT> fp(count);
        std::vector<UINT> rows(count);std::vector<UINT64> rowSizes(count);
        UINT64 bytes=0;device->GetCopyableFootprints(&desc,0,count,0,fp.data(),rows.data(),rowSizes.data(),&bytes);
        auto upload=buffer(bytes);uint8_t* mappedData=mapped(upload.Get());size_t offset=0;
        for(UINT i=0;i<count;i++){
            if(rowSizes[i]*rows[i]+offset>size)throw std::runtime_error("Truncated texture");
            for(UINT y=0;y<rows[i];y++){
                memcpy(mappedData+fp[i].Offset+size_t(y)*fp[i].Footprint.RowPitch,data+offset,rowSizes[i]);
                offset+=rowSizes[i];
            }
            D3D12_TEXTURE_COPY_LOCATION dest{im.res.Get(),D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX};dest.SubresourceIndex=i;
            D3D12_TEXTURE_COPY_LOCATION src{upload.Get(),D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT};src.PlacedFootprint=fp[i];
            list->CopyTextureRegion(&dest,0,0,0,&src,nullptr);
        }
        upload->Unmap(0,nullptr);staging.push_back(upload);
        im.set(cmd(),PSREAD);
        return offset;
    }
    void uploadUI(Image& im,DXGI_FORMAT format=DXGI_FORMAT_B8G8R8A8_UNORM,
                  const D3D12_BOX* boxes=nullptr,UINT count=0){
        im.set(cmd(),TOCOPY);
        D3D12_TEXTURE_COPY_LOCATION to{im.res.Get(),D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX};
        D3D12_TEXTURE_COPY_LOCATION from{active().ui.Get(),D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT};
        from.PlacedFootprint.Footprint={format,width,height,1,uiStride};
        if(!count)list->CopyTextureRegion(&to,0,0,0,&from,nullptr);
        else for(UINT i=0;i<count;++i){
            const auto& box=boxes[i];
            list->CopyTextureRegion(&to,box.left,box.top,0,&from,&box);
        }
        im.set(cmd(),SRVREAD);
    }
    void rect(UINT w,UINT h){
        D3D12_VIEWPORT v{0,0,(float)w,(float)h,0,1};
        D3D12_RECT r{0,0,(LONG)w,(LONG)h};
        list->RSSetViewports(1,&v);list->RSSetScissorRects(1,&r);
    }
    Res capture(){
        auto& im=target();im.set(cmd(),FROMCOPY);
        auto readback=buffer(uint64_t(uiStride)*height,D3D12_HEAP_TYPE_READBACK);
        D3D12_TEXTURE_COPY_LOCATION from{im.res.Get(),D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX};
        D3D12_TEXTURE_COPY_LOCATION to{readback.Get(),D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT};
        to.PlacedFootprint.Footprint={SDR,width,height,1,uiStride};
        list->CopyTextureRegion(&to,0,0,0,&from,nullptr);
        return readback;
    }
    void writeCapture(IWICImagingFactory* wic,Res r,const std::wstring& file){
        flush();
        // Offline footage: exact post-composite RGBA samples for the encoder.
        // D3D12 row padding must never become part of the next scanline.
        if(file.ends_with(L".rgba")){
            BYTE* bytes=nullptr;
            DX(r->Map(0,nullptr,(void**)&bytes));
            HANDLE out=CreateFileW(file.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
            bool ok=out!=INVALID_HANDLE_VALUE;
            const UINT rows=uiStride==width*4?height:1;
            const DWORD size=rows*width*4;
            for(UINT y=0;ok&&y<height;y+=rows){
                DWORD written=0;
                ok=WriteFile(out,bytes+size_t(y)*uiStride,size,&written,nullptr)&&written==size;
            }
            if(out!=INVALID_HANDLE_VALUE)CloseHandle(out);
            r->Unmap(0,nullptr);
            if(!ok)throw std::runtime_error("Cannot write movie frame");
            return;
        }
        ComPtr<IWICStream> stream;DX(wic->CreateStream(&stream));
        DX(stream->InitializeFromFilename(file.c_str(),GENERIC_WRITE));
        ComPtr<IWICBitmapEncoder> enc;DX(wic->CreateEncoder(GUID_ContainerFormatPng,nullptr,&enc));
        DX(enc->Initialize(stream.Get(),WICBitmapEncoderNoCache));
        ComPtr<IWICBitmapFrameEncode> frame;DX(enc->CreateNewFrame(&frame,nullptr));
        DX(frame->Initialize(nullptr));DX(frame->SetSize(width,height));
        WICPixelFormatGUID format=GUID_WICPixelFormat32bppBGRA;
        DX(frame->SetPixelFormat(&format));
        if(format!=GUID_WICPixelFormat32bppBGRA)throw std::runtime_error("Cannot export BGRA");
        BYTE* p=nullptr;DX(r->Map(0,nullptr,(void**)&p));
        std::vector<BYTE> copy(p,p+size_t(uiStride)*height);
        r->Unmap(0,nullptr);
        for(size_t i=0;i<copy.size();i+=4)std::swap(copy[i],copy[i+2]);
        DX(frame->WritePixels(height,uiStride,uiStride*height,copy.data()));
        DX(frame->Commit());DX(enc->Commit());
    }
    void releaseSwap(){
        if(!swap)return;
        flush();
        for(auto& b:back)b.res.Reset();
        swap.Reset();
    }
    void diagnostics(){
        ComPtr<ID3D12InfoQueue> iq;
        if(FAILED(device.As(&iq)))return;
        UINT64 count=iq->GetNumStoredMessages();
        for(UINT64 i=0;i<std::min(count,UINT64(70));i++){
            SIZE_T len=0;iq->GetMessage(i,nullptr,&len);
            std::vector<char> buf(len);auto msg=(D3D12_MESSAGE*)buf.data();
            if(SUCCEEDED(iq->GetMessage(i,msg,&len)))trace("DX12 %d: %s",msg->Severity,msg->pDescription);
        }
        iq->ClearStoredMessages();
    }
};
}
