import * as React from 'react';

declare module 'react-icons/lib' {
  export interface IconBaseProps extends React.SVGAttributes<SVGElement> {
    className?: string;
    size?: string | number;
    color?: string;
    title?: string;
  }
}

declare module 'react-icons' {
  export interface IconBaseProps extends React.SVGAttributes<SVGElement> {
    className?: string;
    size?: string | number;
    color?: string;
    title?: string;
  }
}
