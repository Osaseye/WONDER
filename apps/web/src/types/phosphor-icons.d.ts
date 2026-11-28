import * as React from 'react';

declare module '@phosphor-icons/react' {
  export interface IconProps extends React.SVGAttributes<SVGSVGElement> {
    className?: string;
  }
}
