#pragma once
#include <emmintrin.h>
namespace direct {
// Dense forecast pages are published synchronously to both the CPU sampler
// and GPU mirrors. Use double intermediates in the same order as JavaScript.
// No JS-owned storage or pointers escape the call.
inline Value mixForecast(const CallbackInfo& info) {
    return safe(info,[&]() -> Value {
        const size_t count=uint(info[3]);
        const double mix=numeric(info[4]),blend=numeric(info[6],1);
        auto floats=[&](Value value){
            if(!value.IsTypedArray() || value.As<Napi::TypedArray>().TypedArrayType()!=napi_float32_array)
                throw std::runtime_error("Expected Float32Array forecast");
            auto a=value.As<Napi::Float32Array>();
            if(a.ElementLength()<count || (count&&!a.Data()))throw std::runtime_error("Forecast page size mismatch");
            return a.Data();
        };
        float* out=floats(info[0]);
        const float *a=floats(info[1]), *b=floats(info[2]), *held=known(info[5])?floats(info[5]):nullptr;
        const auto w0=_mm_set1_pd(1-mix), w1=_mm_set1_pd(mix);
        const auto old=_mm_set1_pd(1-blend), amount=_mm_set1_pd(blend);
        size_t i=0;
        for(;i+4<=count;i+=4){
            const auto l=_mm_loadu_ps(a+i), r=_mm_loadu_ps(b+i);
            auto lo=_mm_add_pd(_mm_mul_pd(_mm_cvtps_pd(l),w0),_mm_mul_pd(_mm_cvtps_pd(r),w1));
            auto hi=_mm_add_pd(_mm_mul_pd(_mm_cvtps_pd(_mm_movehl_ps(l,l)),w0),_mm_mul_pd(_mm_cvtps_pd(_mm_movehl_ps(r,r)),w1));
            if(held){
                const auto h=_mm_loadu_ps(held+i);
                lo=_mm_add_pd(_mm_mul_pd(_mm_cvtps_pd(h),old),_mm_mul_pd(lo,amount));
                hi=_mm_add_pd(_mm_mul_pd(_mm_cvtps_pd(_mm_movehl_ps(h,h)),old),_mm_mul_pd(hi,amount));
            }
            _mm_storeu_ps(out+i,_mm_movelh_ps(_mm_cvtpd_ps(lo),_mm_cvtpd_ps(hi)));
        }
        for(;i<count;i++){
            const double v=a[i]*(1-mix)+b[i]*mix;
            out[i]=float(held?held[i]*(1-blend)+v*blend:v);
        }
        return ok(info.Env());
    });
}
}
