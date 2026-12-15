// Depth-only card for hand occlusion (ArMapHandOccluder): writes depth where the segmentation
// mask says "hand / person", nothing else, so virtual objects behind the hand fail the depth
// test and the camera picture of the hand shows through. The mask is looked up by screen
// position (_MaskST maps screen UV to mask UV, for a camera image cropped to the screen).
Shader "ArMap/HandOccluder"
{
    Properties
    {
        _MaskTex ("Mask (R)", 2D) = "black" {}
        _MaskST ("Screen UV to mask UV (scale xy, offset zw)", Vector) = (1, 1, 0, 0)
        _Cutoff ("Cutoff", Range(0, 1)) = 0.5
    }
    SubShader
    {
        Tags { "Queue" = "Geometry-10" "RenderType" = "Opaque" "IgnoreProjector" = "True" }
        Pass
        {
            ColorMask 0
            ZWrite On
            ZTest LEqual
            Cull Off

            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"

            sampler2D _MaskTex;
            float4 _MaskST;
            float _Cutoff;

            struct v2f
            {
                float4 pos : SV_POSITION;
                float4 screen : TEXCOORD0;
            };

            v2f vert(float4 vertex : POSITION)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(vertex);
                o.screen = ComputeScreenPos(o.pos);
                return o;
            }

            fixed4 frag(v2f i) : SV_Target
            {
                float2 uv = i.screen.xy / i.screen.w;
                uv = uv * _MaskST.xy + _MaskST.zw;
                clip(tex2D(_MaskTex, uv).r - _Cutoff);
                return 0;
            }
            ENDCG
        }
    }
}
