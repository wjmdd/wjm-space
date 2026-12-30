#pragma once

namespace direct {
// Evaluate the same 256 x 256 contact window as Grove.compose. All masks
// remain available to both CPU plant placement and the GPU on this frame.
inline Value composeGrove(const CallbackInfo& info) {
    return safe(info,[&]()->Value {
        constexpr int side=256, width=side*2, start=width*width*2, block=16;
        constexpr unsigned int tileCount=side*side/(block*block);
        if(!info[0].IsArray() || !info[1].IsArray())
            throw std::runtime_error("Missing grove planes or tiles");
        auto layers=info[0].As<Napi::Array>(), cells=info[1].As<Napi::Array>();
        if(layers.Length()<5 || cells.Length()!=tileCount)
            throw std::runtime_error("Invalid grove window");
        // Resolve all JS properties before taking pointers (getters may
        // detach buffers). The handles and their storage stay on this call.
        Value refs[tileCount+5];
        for(unsigned i=0;i<5;i++)refs[i]=layers.Get(i);
        for(unsigned i=0;i<tileCount;i++)refs[5+i]=cells.Get(i);
        auto floats=[](Value v,size_t n) {
            if(!v.IsTypedArray() || v.As<Napi::TypedArray>().TypedArrayType()!=napi_float32_array)
                throw std::runtime_error("Expected grove Float32Array");
            auto a=v.As<Napi::Float32Array>();
            if(a.ElementLength()<n || !a.Data())throw std::runtime_error("Short grove input");
            return a.Data();
        };
        float* planes[5];
        const float* tiles[tileCount];
        for(unsigned i=0;i<5;i++)planes[i]=floats(refs[i],side*side);
        for(unsigned i=0;i<tileCount;i++)tiles[i]=floats(refs[5+i],block*block*9);
        if(!info[2].IsTypedArray() || info[2].As<Napi::TypedArray>().TypedArrayType()!=napi_uint8_array)
            throw std::runtime_error("Expected grove R8 atlas");
        auto image=info[2].As<Napi::Uint8Array>();
        if(image.ElementLength()<start+width*width || !image.Data())
            throw std::runtime_error("Short grove atlas");
        auto* pixels=image.Data()+start;
        auto clamp=[](double x){return std::max(0.,std::min(1.,x));};
        auto smooth=[&](double a,double b,double x){
            const double t=clamp((x-a)/(b-a)); return t*t*(3-2*t);
        };
        auto pack=[](double x){
            // Inputs are finite and non-negative after clamping.
            const double v=x*255.;
            const int i=static_cast<int>(v);
            return static_cast<unsigned char>(i+(v-i>=.5));
        };
        for(int y=0;y<side;y+=block)for(int x=0;x<side;x+=block){
            const auto* tile=tiles[(y/block)*(side/block)+x/block];
            for(int j=y;j<y+block;j++)for(int i=x;i<x+block;i++,tile+=9){
                const int k=j*side+i, row=j*width+i;
                const double wood=tile[0], wet=tile[1], patch=tile[2], broad=tile[3], fine=tile[4];
                const double breaks=tile[5], contour=tile[6], grade=tile[7], grass=tile[8];
                const double foot=clamp(planes[0][k]);
                const double shade=clamp((planes[3][k]*.89+wood*.22)*(1.-planes[4][k]));
                const double mat=(1.-grass)*smooth(.39,.94,shade*.37+patch*.75+wood*.13-.18);
                double wear=planes[2][k];
                if(grass<1. && foot<1. && grade<3.8 && wood>.18 && breaks>-.24) {
                    const double u=std::abs(contour+foot*.29);
                    const double v=std::abs(contour+.46*breaks-.11+.16*broad);
                    if(u<.135) {
                        const double way=(1.-smooth(.018,.135,u))*smooth(.18,.67,wood)
                            *smooth(-.24,.42,breaks)*(1.-smooth(.9,3.8,grade))*(1.-foot);
                        wear=std::max(wear,way*(1.-grass));
                    }
                    if(v<.095 && wood>.31 && wet>.53){
                        const double fork=(1.-smooth(.012,.095,v))*smooth(.53,.87,wet)*smooth(-.24,.47,breaks)
                            *smooth(.31,.67,wood)*(1.-smooth(.89,3.8,grade))*(1.-foot);
                        wear=std::max(wear,fork*.81*(1.-grass));
                    }
                }
                wear=clamp(wear*(1.+.16*fine));
                const double moss=clamp(std::max(double(planes[1][k]),mat*smooth(.42,.89,wet*.53+shade*.24+.24-.25*broad)))*(1.-wear);
                planes[0][k]=float(std::max(foot,std::max(mat,wear)));
                planes[1][k]=float(moss);
                planes[2][k]=float(wear);
                planes[3][k]=float(shade);
                // JS packs the rounded Float32 bare and moss planes but
                // retains double precision for wear and optical depth.
                pixels[row]=pack(planes[0][k]);
                pixels[row+side]=pack(planes[1][k]);
                pixels[row+width*side]=pack(wear);
                pixels[row+width*side+side]=pack(shade);
            }
        }
        return ok(info.Env());
    });
}
}
