// Native display pass. The game's original film transform, glare and bloom have
// already run on the reconstructed HDR image. Both input views are in sRGB.
Texture2D<float4> background : register(t0);
Texture2D<float4> interfaceLayer : register(t1);
float4 screenVS(uint v : SV_VertexID, out float2 uv:TEXCOORD0) : SV_Position {
    uv=float2(v==2?2:0,v==1?2:0);
    return float4(v==2 ? 3:-1, v==1 ? -3:1,0,1);
}
float2 motionPS(float4 pixel:SV_Position, float2 uv:TEXCOORD0):SV_Target {
    uint w,h;
    background.GetDimensions(w,h);
    return background.Load(int3(min(uint2(uv*float2(w,h)),uint2(w-1,h-1)),0)).rg;
}
float4 scenePS(float4 pixel:SV_Position):SV_Target {
    return float4(background.Load(int3(pixel.xy,0)).rgb,1);
}
float4 combinePS(float4 pixel:SV_Position):SV_Target {
    int3 p=int3(pixel.xy,0);
    float3 scene=background.Load(p).rgb;
    float4 hud=interfaceLayer.Load(p);
    return float4(scene*(1-hud.a)+hud.rgb,1);
}
