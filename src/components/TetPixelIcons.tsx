interface PixelIconProps {
  className?: string;
  size?: number;
}

/** 16×16 festive Tết corner building icon for Photocopy 115 */
export function PixelBuildingIcon({ className = "", size = 22 }: PixelIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={`pixelated ${className}`}
    >
      {/* Roof & warm ivory-terracotta upper facade */}
      <rect x="2" y="1" width="12" height="2" fill="#FFFCF2" />
      <rect x="2" y="3" width="12" height="7" fill="#E89A78" />
      <rect x="4" y="4" width="3" height="2" fill="#FFEDAB" />
      <rect x="9" y="4" width="3" height="2" fill="#FFEDAB" />
      {/* Lacquered red signboard with gold trim */}
      <rect x="3" y="7" width="10" height="2" fill="#861B16" />
      <rect x="4" y="7" width="8" height="1" fill="#FFC83D" />
      {/* Festive Tết red-gold-ivory awning */}
      <rect x="1" y="10" width="2" height="2" fill="#B9231B" />
      <rect x="3" y="10" width="2" height="2" fill="#FFC83D" />
      <rect x="5" y="10" width="2" height="2" fill="#FFFCF2" />
      <rect x="7" y="10" width="2" height="2" fill="#B9231B" />
      <rect x="9" y="10" width="2" height="2" fill="#FFFCF2" />
      <rect x="11" y="10" width="2" height="2" fill="#FFC83D" />
      <rect x="13" y="10" width="2" height="2" fill="#B9231B" />
      <rect x="1" y="12" width="14" height="1" fill="#FFC83D" />
      {/* Pillars with red câu đối & warm doorway */}
      <rect x="2" y="13" width="3" height="3" fill="#B9231B" />
      <rect x="3" y="14" width="1" height="1" fill="#FFC83D" />
      <rect x="5" y="13" width="6" height="3" fill="#291B16" />
      <rect x="6" y="14" width="4" height="2" fill="#FFC83D" />
      <rect x="11" y="13" width="3" height="3" fill="#B9231B" />
      <rect x="12" y="14" width="1" height="1" fill="#FFC83D" />
    </svg>
  );
}

/** 12×12 5-petal golden Hoa Mai blossom */
export function PixelMaiIcon({ className = "", size = 14 }: PixelIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={`pixelated shrink-0 ${className}`}
    >
      <rect x="4" y="0" width="4" height="4" fill="#FFC83D" />
      <rect x="5" y="1" width="2" height="1" fill="#FFF79B" />
      <rect x="8" y="3" width="4" height="4" fill="#FFC83D" />
      <rect x="9" y="4" width="2" height="1" fill="#FFF79B" />
      <rect x="7" y="8" width="4" height="4" fill="#EE9818" />
      <rect x="7" y="8" width="3" height="3" fill="#FFC83D" />
      <rect x="1" y="8" width="4" height="4" fill="#EE9818" />
      <rect x="2" y="8" width="3" height="3" fill="#FFC83D" />
      <rect x="0" y="3" width="4" height="4" fill="#FFC83D" />
      <rect x="1" y="4" width="2" height="1" fill="#FFF79B" />
      <rect x="4" y="4" width="4" height="4" fill="#D97706" />
      <rect x="5" y="4" width="2" height="2" fill="#FFF79B" />
    </svg>
  );
}

/** 12×12 red & gold Tết lantern */
export function PixelLanternIcon({ className = "", size = 14 }: PixelIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={`pixelated shrink-0 ${className}`}
    >
      <rect x="5" y="0" width="2" height="1" fill="#291B16" />
      <rect x="4" y="1" width="4" height="1" fill="#FFC83D" />
      <rect x="2" y="2" width="8" height="6" fill="#B9231B" />
      <rect x="1" y="3" width="10" height="4" fill="#DD302D" />
      <rect x="4" y="2" width="4" height="6" fill="#F04424" />
      <rect x="5" y="3" width="2" height="4" fill="#FFB52E" />
      <rect x="4" y="8" width="4" height="2" fill="#FFC83D" />
      <rect x="5" y="10" width="2" height="2" fill="#B9231B" />
    </svg>
  );
}

/** 12×12 lucky red envelope (Lì xì) */
export function PixelLixiIcon({ className = "", size = 14 }: PixelIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={`pixelated shrink-0 ${className}`}
    >
      <rect x="2" y="0" width="8" height="12" fill="#861B16" />
      <rect x="3" y="1" width="6" height="10" fill="#B9231B" />
      <rect x="3" y="2" width="6" height="1" fill="#FFC83D" />
      <rect x="4" y="5" width="4" height="4" fill="#FFC83D" />
      <rect x="5" y="6" width="2" height="2" fill="#B9231B" />
    </svg>
  );
}

/** 12×12 green lá dong Bánh Chưng */
export function PixelBanhChungIcon({ className = "", size = 14 }: PixelIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={`pixelated shrink-0 ${className}`}
    >
      <rect x="1" y="1" width="10" height="10" fill="#104632" />
      <rect x="2" y="2" width="8" height="8" fill="#176347" />
      <rect x="2" y="2" width="8" height="2" fill="#347943" />
      <rect x="5" y="1" width="2" height="10" fill="#FFE9A0" />
      <rect x="1" y="5" width="10" height="2" fill="#FFE9A0" />
      <rect x="5" y="5" width="2" height="2" fill="#FFC83D" />
    </svg>
  );
}
